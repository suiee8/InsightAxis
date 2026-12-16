"""Synthetic identities only. No app storage or production providers."""

import secrets
import time

import pytest

from insightaxis_api.sessions import ABSOLUTE, IDLE, Sessions

OWNER = "owner@example.test"
MEMBER = "member@example.test"
KEY = secrets.token_hex(32)


@pytest.fixture
def store(tmp_path):
    return Sessions(tmp_path / "auth.db", KEY, OWNER + "," + MEMBER, OWNER)


def call(store, op, **kwargs):
    return store.command(dict(request=secrets.token_hex(24), op=op, at=int(time.time()), **kwargs))


def login(store, email=OWNER, handle="", proof=0, subject=None):
    state = secrets.token_hex(24)
    assert call(store, "begin", state=state, handle=handle)
    grant = call(store, "consume", state=state, handle=handle)
    assert not call(store, "consume", state=state, handle=handle)
    return call(
        store,
        "issue",
        receipt=grant["receipt"],
        handle=handle,
        email=email,
        sub=subject or email.split("@")[0],
        proof=proof,
    )


def test_authority_and_step_up(store, monkeypatch):
    now = int(time.time())
    monkeypatch.setattr(time, "time", lambda: now)
    member = login(store, MEMBER)["token"]
    owner = login(store)["token"]
    assert store.authorize(member, False, "GET", "/api/v1/time") == 200
    assert store.authorize(member, False, "GET", "/api/v1/ledger") == 403
    assert store.authorize(owner, False, "GET", "/api/v1/ledger") == 200
    assert store.authorize(owner, False, "GET", "/api/v1/unknown") == 403
    assert store.authorize(owner, False, "POST", "/api/v1/ai/providers") == 403
    assert not login(store, MEMBER, owner, now)
    assert not login(store, OWNER, owner, now - 90)
    assert not login(store, subject="changed")
    elevated = login(store, OWNER, owner, now)["token"]
    assert store.authorize(owner, False, "GET", "/api/v1/ledger") == 401
    assert store.authorize(elevated, False, "POST", "/api/v1/ai/providers") == 200
    assert call(store, "export", handle=elevated)
    now += 301
    assert not call(store, "export", handle=elevated)
    assert store.authorize(elevated, False, "POST", "/api/v1/ai/providers") == 403
    assert store.authorize("", True, "POST", "/api/v1/learning/quant/claim") == 200
    assert store.authorize("", True, "POST", "/api/v1/ai/providers") == 403
    with store.connect() as db:
        events = db.execute("SELECT actor,event,outcome FROM audit").fetchall()
        assert events and all(OWNER not in str(tuple(r)) and elevated not in str(tuple(r)) for r in events)


def test_rotation_revocation_and_timeout(store, monkeypatch):
    now = int(time.time())
    monkeypatch.setattr(time, "time", lambda: now)
    first = login(store)["token"]
    other = login(store)["token"]
    now += IDLE // 2
    rotated = call(store, "renew", handle=first)["token"]
    assert not call(store, "check", handle=first)
    assert call(store, "everywhere", handle=rotated)
    assert not call(store, "check", handle=other)
    assert not call(store, "check", handle=rotated)
    idle = login(store)["token"]
    current = login(store)["token"]
    for _ in range(ABSOLUTE // (IDLE // 2) - 1):
        now += IDLE // 2
        current = call(store, "renew", handle=current)["token"]
    assert not call(store, "check", handle=idle)
    now += IDLE // 2
    assert not call(store, "check", handle=current)


def test_limits_and_removal(store):
    handle = login(store, MEMBER)["token"]
    for _ in range(29):
        assert call(store, "begin", state=secrets.token_hex(24))
    assert not call(store, "begin", state=secrets.token_hex(24))
    restricted = Sessions(store.path, KEY, OWNER, OWNER)
    assert not call(restricted, "check", handle=handle)
    assert not call(store, "check", handle=handle)
    with pytest.raises(ValueError):
        Sessions(store.path, KEY, "", OWNER)


def test_private_boundary_and_signed_session_commands(store):
    from fastapi import FastAPI

    from insightaxis_api import record_json
    from insightaxis_api.boundary import Boundary
    from insightaxis_api.config import Settings
    from insightaxis_api.private_host import PrivateHostMiddleware

    from .signed_client import TestClient

    app = FastAPI()
    service = secrets.token_hex(32)
    app.state.api_token = service
    app.add_middleware(PrivateHostMiddleware, sessions=store)
    app.add_middleware(Boundary,settings=Settings(data_dir=store.path.parent,app_mode="private-host"))

    @app.get("/api/v1/ledger")
    def page():
        return {"ok": True}

    with TestClient(app, headers={"content-type": "application/json"}) as c:

        def submit(body):
            return c.post(
                "/internal/session", content=body, headers={"x-ia-proof": store.mac(b"auth:" + body)}
            )

        def payload(op, **extra):
            return record_json.dumps(dict(op=op, at=int(time.time()), request=secrets.token_hex(24), **extra))

        assert c.get("/api/v1/ledger").status_code == 401
        state = secrets.token_hex(32)
        body = payload("begin", state=state)
        assert c.post("/internal/session", content=body).status_code == 403
        assert submit(body).status_code == 200
        assert submit(body).status_code == 403
        receipt = submit(payload("consume", state=state)).json()["receipt"]
        handle = submit(payload("issue", receipt=receipt, email=OWNER, sub="owner")).json()["token"]
        headers = {"x-ia-session": handle}
        assert c.get("/api/v1/ledger", headers=headers).status_code == 200
        assert c.get("/api/v1/ledger?export=json", headers=headers).status_code == 403
        assert submit(payload("logout", handle=handle)).status_code == 200
        assert c.get("/api/v1/ledger", headers=headers).status_code == 401


def test_grant_order_parent_expiry_and_revocation(store, monkeypatch):
    now = int(time.time())
    monkeypatch.setattr(time, "time", lambda: now)
    owner = login(store)["token"]
    second = login(store)["token"]
    member = login(store, MEMBER)["token"]

    def begin():
        state = secrets.token_hex(24)
        assert call(store, "begin", state=state, handle=owner)
        return state

    def issue(grant, handle):
        return call(store, "issue", receipt=grant, handle=handle, email=OWNER, sub="owner", proof=now)

    state = begin()
    assert not call(store, "begin", state=state, handle=member)
    assert not issue(state, owner)
    assert not call(store, "consume", state=state, handle=member)
    for wrong in (second, member, ""):
        grant = call(store, "consume", state=begin(), handle=owner)["receipt"]
        assert not issue(grant, wrong)
        assert not issue(grant, owner)
    expired = call(store, "consume", state=begin(), handle=owner)["receipt"]
    now += 31
    assert not issue(expired, owner)
    revoked = call(store, "consume", state=begin(), handle=owner)["receipt"]
    assert call(store, "everywhere", handle=owner)
    assert not issue(revoked, owner)
    assert not call(store, "export", handle=second)
