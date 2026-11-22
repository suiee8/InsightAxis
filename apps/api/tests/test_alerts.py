"""Alerts: rules, fired events, the in-app feed, Web Push encryption and delivery, Telegram, safety.

No browser push service and no Telegram are reachable here, so delivery goes to a mock transport. The push
message is decrypted with the independent ``http_ece`` library to show the bytes are valid RFC 8291.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import http_ece
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from fastapi.testclient import TestClient
from pydantic import SecretStr

from insightaxis_api.ai.client import HttpResult
from insightaxis_api.alerts.push import b64u, encrypt, endpoint_allowed, load_vapid, unb64u
from insightaxis_api.config import Settings
from insightaxis_api.main import create_app
from insightaxis_api.store import CandleStore

from .conftest import AUTH, FakeProvider

ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123"
TG_TOKEN = "123456:TELEGRAM-SECRET-TOKEN-abcdefghij"


class Net:
    """Records every outbound call. ``status_by_host`` decides the answer."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.status: dict[str, int] = {}

    async def __call__(
        self, method: str, url: str, headers: dict[str, str], body: bytes | None, timeout: float
    ) -> HttpResult:
        self.calls.append({"method": method, "url": url, "headers": headers, "body": body})
        host = url.split("/")[2]
        return HttpResult(self.status.get(host, 201), b"{}")


class Browser:
    """What a browser holds for a push subscription."""

    def __init__(self) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.auth = b"0123456789abcdef"
        raw = self.key.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
        self.sub = {"endpoint": ENDPOINT, "keys": {"p256dh": b64u(raw), "auth": b64u(self.auth)}}

    def decrypt(self, body: bytes) -> dict[str, Any]:
        plain = http_ece.decrypt(body, private_key=self.key, auth_secret=self.auth, version="aes128gcm")
        return json.loads(plain)  # type: ignore[no-any-return]


@pytest.fixture
def net() -> Net:
    return Net()


def make_client(settings: Settings, net: Net) -> TestClient:
    app = create_app(
        settings, providers={"binance": FakeProvider()}, store=CandleStore(":memory:"), ai_transport=net
    )
    return TestClient(app, headers=AUTH)


@pytest.fixture
def ac(settings: Settings, net: Net) -> Iterator[TestClient]:
    with make_client(settings, net) as c:
        yield c


RULE = {
    "kind": "price",
    "venue": "binance",
    "symbol": "BTC/USDT",
    "timeframe": "1m",
    "params": {"op": "above", "level": 100},
}


def add(c: TestClient, **kw: Any) -> dict[str, Any]:
    r = c.post("/api/v1/alerts/rules", json={**RULE, **kw})
    assert r.status_code == 201, r.text
    return r.json()  # type: ignore[no-any-return]


class TestPushCrypto:
    def test_a_browser_can_decrypt_what_we_send(self) -> None:
        b = Browser()
        msg = json.dumps({"title": "BTC above 100", "body": "last 101", "data": {"n": 1}}).encode()
        body = encrypt(msg, b.sub["keys"]["p256dh"], b.sub["keys"]["auth"])
        assert (
            body[16:20] == (4096).to_bytes(4, "big") and body[20] == 65
        )  # header: salt, record size, key id length
        assert b.decrypt(body) == {"title": "BTC above 100", "body": "last 101", "data": {"n": 1}}
        assert msg not in body

    def test_each_message_uses_a_fresh_key_and_salt(self) -> None:
        b = Browser()
        a1, a2 = (encrypt(b"same", b.sub["keys"]["p256dh"], b.sub["keys"]["auth"]) for _ in range(2))
        assert a1 != a2 and a1[:16] != a2[:16] and a1[21:86] != a2[21:86]

    def test_a_different_browser_cannot_decrypt_it(self) -> None:
        a, other = Browser(), Browser()
        body = encrypt(b"secret", a.sub["keys"]["p256dh"], a.sub["keys"]["auth"])
        with pytest.raises(Exception):  # noqa: B017 (the reference library raises its own error type)
            other.decrypt(body)

    def test_bad_keys_and_big_payloads_are_refused(self) -> None:
        b = Browser()
        with pytest.raises(ValueError, match="keys"):
            encrypt(b"x", "AAAA", b.sub["keys"]["auth"])
        with pytest.raises(ValueError, match="keys"):
            encrypt(b"x", b.sub["keys"]["p256dh"], b64u(b"short"))
        with pytest.raises(ValueError, match="too large"):
            encrypt(b"x" * 5000, b.sub["keys"]["p256dh"], b.sub["keys"]["auth"])

    def test_vapid_header_verifies(self, tmp_path: Path) -> None:
        v = load_vapid(tmp_path / "v.pem", "mailto:me@example.com")
        assert (
            load_vapid(tmp_path / "v.pem", "mailto:me@example.com").public_key == v.public_key
        )  # stable across restarts
        h = v.authorization(ENDPOINT, now=1_700_000_000)
        token = h.split("t=")[1].split(",")[0]
        head, claims, sig = token.split(".")
        assert json.loads(unb64u(head)) == {"typ": "JWT", "alg": "ES256"}
        c = json.loads(unb64u(claims))
        assert c == {
            "aud": "https://fcm.googleapis.com",
            "exp": 1_700_000_000 + 12 * 3600,
            "sub": "mailto:me@example.com",
        }
        pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), unb64u(v.public_key))
        raw = unb64u(sig)
        pub.verify(
            encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")),
            f"{head}.{claims}".encode(),
            ec.ECDSA(hashes.SHA256()),
        )
        assert h.endswith(f"k={v.public_key}") and len(unb64u(v.public_key)) == 65
        assert (tmp_path / "v.pem").stat().st_size > 100

    def test_only_browser_push_services_are_allowed(self) -> None:
        good = [
            "https://fcm.googleapis.com/fcm/send/x",
            "https://updates.push.services.mozilla.com/wpush/v2/x",
            "https://wns2-par02p.notify.windows.com/w/?token=x",
            "https://web.push.apple.com/x",
        ]
        bad = [
            "http://fcm.googleapis.com/x",
            "https://evil.example/x",
            "https://fcm.googleapis.com.evil.example/x",
            "https://169.254.169.254/x",
            "https://localhost/x",
            "https://user:p@fcm.googleapis.com/x",
            "ftp://fcm.googleapis.com/x",
        ]
        assert all(endpoint_allowed(u) for u in good)
        assert not any(endpoint_allowed(u) for u in bad)
        assert endpoint_allowed("https://relay.example/x", ("relay.example",))


class TestRules:
    def test_create_list_patch_delete(self, ac: TestClient) -> None:
        r = add(ac, params={"op": "below", "level": 90.5})
        assert (
            r["enabled"] and r["params"] == {"op": "below", "level": 90.5} and r["label"].startswith("price")
        )
        assert [x["id"] for x in ac.get("/api/v1/alerts/rules").json()["rules"]] == [r["id"]]
        p = ac.patch(
            f"/api/v1/alerts/rules/{r['id']}", json={"label": "mine", "repeat": "every", "enabled": False}
        ).json()
        assert (p["label"], p["repeat"], p["enabled"]) == ("mine", "every", False)
        assert ac.get("/api/v1/alerts/rules?enabled=true").json()["rules"] == []
        assert ac.delete(f"/api/v1/alerts/rules/{r['id']}").status_code == 204
        assert ac.delete(f"/api/v1/alerts/rules/{r['id']}").status_code == 404

    @pytest.mark.parametrize(
        ("kind", "params"),
        [
            ("price", {"op": "sideways", "level": 1}),
            ("price", {"op": "above"}),
            ("price", {"op": "above", "level": -5}),
            ("price", {"op": "above", "level": 1, "x": 1}),
            ("indicator_cross", {"indicator": "stoch", "direction": "up"}),
            ("indicator_cross", {"indicator": "ma", "direction": "up", "fast": 30, "slow": 10}),
            ("indicator_cross", {"indicator": "rsi", "direction": "up", "level": 150}),
            ("pattern", {"layers": []}),
            ("pattern", {"layers": ["zone"]}),
            ("pattern", {"dir": "sideways"}),
            ("wave_invalidation", {"degree": "grand"}),
            ("verdict_change", {"anything": 1}),
        ],
    )
    def test_bad_parameters_are_refused(self, ac: TestClient, kind: str, params: dict[str, Any]) -> None:
        assert (
            ac.post("/api/v1/alerts/rules", json={**RULE, "kind": kind, "params": params}).status_code == 422
        )

    def test_every_kind_can_be_created_with_defaults_filled(self, ac: TestClient) -> None:
        ok = {
            "indicator_cross": {"indicator": "rsi", "direction": "down"},
            "pattern": {},
            "wave_invalidation": {},
            "verdict_change": {},
        }
        out = {k: add(ac, kind=k, params=p)["params"] for k, p in ok.items()}
        assert out["indicator_cross"] == {
            "indicator": "rsi",
            "direction": "down",
            "period": 14,
            "level": 30.0,
        }
        assert out["pattern"] == {"layers": ["candle", "chart", "structure", "sweep"], "dir": "any"}
        assert out["wave_invalidation"] == {"degree": "intermediate"} and out["verdict_change"] == {}

    def test_symbol_timeframe_and_extra_fields_are_validated(self, ac: TestClient) -> None:
        assert ac.post("/api/v1/alerts/rules", json={**RULE, "timeframe": "7m"}).status_code == 422
        assert ac.post("/api/v1/alerts/rules", json={**RULE, "symbol": "btc usdt"}).status_code == 422
        assert ac.post("/api/v1/alerts/rules", json={**RULE, "surprise": 1}).status_code == 422

    def test_state_round_trip_and_reenabling_resets_it(self, ac: TestClient) -> None:
        r = add(ac)
        assert ac.put(
            f"/api/v1/alerts/rules/{r['id']}/state", json={"state": {"holds": True, "lastT": 5}}
        ).json() == {"ok": True}
        assert ac.get("/api/v1/alerts/rules").json()["rules"][0]["state"] == {"holds": True, "lastT": 5}
        ac.patch(f"/api/v1/alerts/rules/{r['id']}", json={"enabled": True})
        assert ac.get("/api/v1/alerts/rules").json()["rules"][0]["state"] == {}
        assert ac.put("/api/v1/alerts/rules/nope/state", json={"state": {}}).status_code == 404
        assert (
            ac.put(f"/api/v1/alerts/rules/{r['id']}/state", json={"state": {"x": "y" * 30000}}).status_code
            == 413
        )

    def test_origin_guard(self, ac: TestClient) -> None:
        evil = {"origin": "https://evil.example"}
        assert ac.post("/api/v1/alerts/rules", json=RULE, headers=evil).status_code == 403
        r = add(ac)
        assert ac.delete(f"/api/v1/alerts/rules/{r['id']}", headers=evil).status_code == 403
        assert (
            ac.post(
                "/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "t", "body": "b"}, headers=evil
            ).status_code
            == 403
        )
        assert ac.post("/api/v1/alerts/test", headers=evil).status_code == 403


class TestFiring:
    def test_a_fired_rule_becomes_an_event_and_a_once_rule_turns_off(self, ac: TestClient) -> None:
        r = add(ac)
        out = ac.post(
            "/api/v1/alerts/fired",
            json={
                "rule_id": r["id"],
                "title": "BTC reached 100",
                "body": "last 101",
                "price": 101.0,
                "state": {"holds": True},
            },
        ).json()
        assert out["id"] >= 1 and out["delivered"] == {"push": {}, "telegram": "off"}
        rule = ac.get("/api/v1/alerts/rules").json()["rules"][0]
        assert (
            rule["enabled"] is False
            and rule["fired_count"] == 1
            and rule["last_fired_at"]
            and rule["state"] == {"holds": True}
        )
        ev = ac.get("/api/v1/alerts/events").json()["events"]
        assert (
            len(ev) == 1
            and ev[0]["title"] == "BTC reached 100"
            and ev[0]["symbol"] == "BTC/USDT"
            and ev[0]["price"] == 101.0
        )
        assert ev[0]["delivered"] == {"push": {}, "telegram": "off"}
        assert ac.get(f"/api/v1/alerts/events?after={ev[0]['id']}").json()["events"] == []

    def test_a_repeating_rule_stays_on(self, ac: TestClient) -> None:
        r = add(ac, repeat="every")
        for _ in range(2):
            ac.post("/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "t", "body": "b"})
        rule = ac.get("/api/v1/alerts/rules").json()["rules"][0]
        assert rule["enabled"] is True and rule["fired_count"] == 2
        assert [e["id"] for e in ac.get("/api/v1/alerts/events").json()["events"]] == [2, 1]  # newest first

    def test_unknown_rule_and_oversized_text(self, ac: TestClient) -> None:
        assert (
            ac.post("/api/v1/alerts/fired", json={"rule_id": "nope", "title": "t", "body": "b"}).status_code
            == 404
        )
        r = add(ac)
        assert (
            ac.post(
                "/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "x" * 500, "body": "b"}
            ).status_code
            == 422
        )


class TestPushDelivery:
    def subscribe(self, c: TestClient, b: Browser) -> None:
        assert c.post("/api/v1/alerts/push/subscribe", json=b.sub).status_code == 201

    def test_a_subscribed_browser_receives_an_encrypted_signed_message(
        self, ac: TestClient, net: Net
    ) -> None:
        b = Browser()
        self.subscribe(ac, b)
        r = add(ac)
        out = ac.post(
            "/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "BTC reached 100", "body": "last 101"}
        ).json()
        assert out["delivered"]["push"] == {"sent": 1}
        call = net.calls[-1]
        assert call["method"] == "POST" and call["url"] == ENDPOINT
        h = call["headers"]
        assert h["content-encoding"] == "aes128gcm" and h["ttl"] and h["authorization"].startswith("vapid t=")
        key = ac.get("/api/v1/alerts/status").json()["vapid_public_key"]
        assert h["authorization"].endswith(f"k={key}")
        msg = b.decrypt(call["body"])
        assert (
            msg["title"] == "BTC reached 100"
            and msg["data"]["symbol"] == "BTC/USDT"
            and msg["data"]["event_id"] == out["id"]
        )

    def test_unsubscribed_browsers_are_dropped_and_failures_are_counted(
        self, ac: TestClient, net: Net
    ) -> None:
        a, b = Browser(), Browser()
        b.sub["endpoint"] = "https://updates.push.services.mozilla.com/wpush/v2/zzz"
        self.subscribe(ac, a)
        self.subscribe(ac, b)
        r = add(ac, repeat="every")
        net.status["fcm.googleapis.com"] = 410
        net.status["updates.push.services.mozilla.com"] = 500
        d = ac.post("/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "t", "body": "b"}).json()[
            "delivered"
        ]
        assert d["push"] == {"failed": 1, "gone": 1}
        assert ac.get("/api/v1/alerts/status").json()["push_subscriptions"] == 1  # the 410 one was removed
        # A failing channel never stops the in-app feed.
        assert len(ac.get("/api/v1/alerts/events").json()["events"]) == 1

    def test_subscription_endpoints_and_keys_are_checked(self, ac: TestClient) -> None:
        b = Browser()
        assert (
            ac.post(
                "/api/v1/alerts/push/subscribe", json={**b.sub, "endpoint": "https://evil.example/x"}
            ).status_code
            == 422
        )
        assert (
            ac.post(
                "/api/v1/alerts/push/subscribe", json={**b.sub, "endpoint": "http://fcm.googleapis.com/x"}
            ).status_code
            == 422
        )
        assert (
            ac.post(
                "/api/v1/alerts/push/subscribe",
                json={"endpoint": ENDPOINT, "keys": {"p256dh": "AAAA", "auth": "AAAA"}},
            ).status_code
            == 422
        )
        assert (
            ac.post("/api/v1/alerts/push/subscribe", json={"endpoint": ENDPOINT, "keys": {}}).status_code
            == 422
        )
        assert ac.get("/api/v1/alerts/status").json()["push_subscriptions"] == 0
        self.subscribe(ac, b)
        self.subscribe(ac, b)  # the same endpoint again replaces, not duplicates
        assert ac.get("/api/v1/alerts/status").json()["push_subscriptions"] == 1
        assert ac.post("/api/v1/alerts/push/unsubscribe", json=b.sub).json() == {"removed": True}
        assert ac.get("/api/v1/alerts/status").json()["push_subscriptions"] == 0

    def test_a_stored_endpoint_that_is_not_allowed_is_never_called(
        self, settings: Settings, net: Net
    ) -> None:
        with make_client(settings, net) as c:
            # Written straight into the database, as a bug or a tampered file could.
            b = Browser()
            c.app.state.ledger.store.add_sub(
                "https://169.254.169.254/steal", b.sub["keys"]["p256dh"], b.sub["keys"]["auth"]
            )  # type: ignore[attr-defined]
            r = add(c)
            d = c.post("/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "t", "body": "b"}).json()[
                "delivered"
            ]
            assert d["push"] == {"blocked": 1} and net.calls == []

    def test_test_notification(self, ac: TestClient, net: Net) -> None:
        self.subscribe(ac, Browser())
        out = ac.post("/api/v1/alerts/test").json()
        assert out["delivered"]["push"] == {"sent": 1} and len(net.calls) == 1


class TestTelegram:
    def test_off_by_default(self, ac: TestClient) -> None:
        assert ac.get("/api/v1/alerts/status").json()["telegram_configured"] is False

    def test_sends_and_never_exposes_the_token(
        self, settings: Settings, net: Net, caplog: pytest.LogCaptureFixture
    ) -> None:
        s = settings.model_copy(update={"telegram_bot_token": SecretStr(TG_TOKEN), "telegram_chat_id": "42"})
        with make_client(s, net) as c:
            assert c.get("/api/v1/alerts/status").json()["telegram_configured"] is True
            r = add(c)
            out = c.post(
                "/api/v1/alerts/fired",
                json={"rule_id": r["id"], "title": "BTC reached 100", "body": "last 101"},
            ).json()
            assert out["delivered"]["telegram"] == "sent"
            call = net.calls[-1]
            assert call["url"] == f"https://api.telegram.org/bot{TG_TOKEN}/sendMessage"
            assert (
                json.loads(call["body"])["chat_id"] == "42"
                and "BTC reached 100" in json.loads(call["body"])["text"]
            )
            texts = [
                c.get("/api/v1/alerts/status").text,
                c.get("/api/v1/alerts/events").text,
                json.dumps(out),
                c.get("/api/v1/alerts/rules").text,
                *[r.getMessage() for r in caplog.records],
            ]
            assert all(TG_TOKEN not in t and "TELEGRAM-SECRET" not in t for t in texts)

    def test_a_telegram_failure_is_reported_without_the_token(self, settings: Settings, net: Net) -> None:
        s = settings.model_copy(update={"telegram_bot_token": SecretStr(TG_TOKEN), "telegram_chat_id": "42"})
        net.status["api.telegram.org"] = 401
        with make_client(s, net) as c:
            r = add(c)
            d = c.post("/api/v1/alerts/fired", json={"rule_id": r["id"], "title": "t", "body": "b"}).json()[
                "delivered"
            ]
            assert d["telegram"] == "error: HTTP 401" and TG_TOKEN not in json.dumps(d)


def test_rules_and_the_vapid_key_survive_a_restart(settings: Settings, net: Net) -> None:
    with make_client(settings, net) as c:
        rid = add(c)["id"]
        key = c.get("/api/v1/alerts/status").json()["vapid_public_key"]
    with make_client(settings, net) as c2:
        assert [r["id"] for r in c2.get("/api/v1/alerts/rules").json()["rules"]] == [rid]
        assert c2.get("/api/v1/alerts/status").json()["vapid_public_key"] == key
    assert (settings.data_dir / "vapid.pem").exists()
    assert base64.urlsafe_b64decode(key + "==")[0] == 4
