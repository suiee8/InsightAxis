import json
import logging
import secrets
import sqlite3
import time
from contextlib import closing
from types import SimpleNamespace

import pytest
from cryptography.exceptions import InvalidTag

from insightaxis_api.backup import FILES, restore, snapshot
from insightaxis_api.logging_setup import JsonFormatter
from insightaxis_api.sessions import Sessions

from .test_sessions import MEMBER, OWNER, call, login


def test_restore_drill(tmp_path):
    root = tmp_path.resolve()
    key = secrets.token_bytes(32)
    archive = root / "snapshot.ia"
    for name in FILES:
        with closing(sqlite3.connect(root / name)) as db:
            db.execute("CREATE TABLE drill(marker TEXT)")
            db.execute("INSERT INTO drill VALUES(?)", ("drill-" + name,))
            db.commit()
    snapshot(root, archive, key)
    assert b"drill-" not in archive.read_bytes()
    restored = root / "isolated"
    restore(archive, restored, key)
    for name in FILES:
        with closing(sqlite3.connect(restored / name)) as db:
            assert db.execute("SELECT marker FROM drill").fetchall() == [("drill-" + name,)]
    with pytest.raises(FileExistsError):
        restore(archive, restored, key)
    with pytest.raises(FileExistsError):
        snapshot(root, archive, key)
    with pytest.raises(InvalidTag):
        restore(archive, root / "wrong", secrets.token_bytes(32))
    altered = root / "altered"
    altered.write_bytes(archive.read_bytes()[:-1])
    with pytest.raises(InvalidTag):
        restore(altered, root / "corrupt", key)
    assert not (root / "wrong").exists() and not (root / "corrupt").exists()


def test_private_scope(tmp_path):
    s = Sessions(tmp_path / "test.db", secrets.token_hex(32), OWNER + "," + MEMBER, OWNER)
    assert s.ready()
    old = login(s)["token"]
    owner = login(s)["token"]
    assert not call(s, "personal-export", handle=owner)
    owner = login(s, OWNER, owner, int(time.time()))["token"]
    member = login(s, MEMBER, login(s, MEMBER)["token"], int(time.time()))["token"]
    assert s.authorize(owner, False, "POST", "/api/v1/privacy") == 200
    assert s.authorize(member, False, "POST", "/api/v1/privacy") == 403
    assert s.authorize("", True, "POST", "/api/v1/privacy") == 403
    profile = call(s, "personal-export", handle=member)["profile"]
    assert profile["email"] == MEMBER and OWNER not in str(profile) and member not in str(profile)
    assert not call(s, "personal-delete", handle=owner, confirmation="wrong")
    assert call(s, "personal-delete", handle=owner, confirmation="DELETE PROFILE")
    assert not call(s, "check", handle=old)
    assert not call(s, "check", handle=owner)
    assert call(s, "check", handle=member)
    assert not login(s, subject="another")
    assert login(s)


def test_workspace(client, monkeypatch):
    state = client.app.state
    url = "/api/v1/privacy"
    assert client.post(url, json={"action": "export"}).status_code == 200
    store = state.ledger.store
    annotations = {"v": {"tags": ["tag"], "notes": "note"}}
    rules = [{"id": 1, "label": "example"}]
    subs = [{"endpoint": "hidden"}]
    monkeypatch.setattr(store, "collection_annotations", lambda: annotations)
    monkeypatch.setattr(store, "rules", lambda: rules)
    monkeypatch.setattr(store, "subs", lambda: subs)
    monkeypatch.setattr(state.ai, "providers", lambda: [{"label": "fixture", "key": "hidden"}])
    monkeypatch.setattr(store, "annotate_verdict", lambda key, tags, note: bool(annotations.pop(key)))
    monkeypatch.setattr(store, "delete_rule", lambda key: rules.clear())
    monkeypatch.setattr(store, "delete_sub", lambda key: subs.clear())
    res = client.post(url, json={"action": "export"})
    assert "hidden" not in res.text and res.json()["collectionNotes"] == annotations
    assert "no-store" in res.headers["cache-control"]
    assert client.post(url, json={"action": "clear"}).status_code in (400, 422)
    assert annotations
    assert client.post(url, json={"action": "clear", "confirmation": "CLEAR WORKSPACE DATA"}).is_success
    assert not (rules or subs or annotations)


def test_ready(client, monkeypatch):
    assert client.get("/internal/ready").status_code == 200
    monkeypatch.setattr(client.app.state, "required_tasks", [SimpleNamespace(done=lambda: True)])
    assert client.get("/internal/ready").status_code == 503
    client.signed_by_default = False
    assert client.get("/internal/ready").status_code in (401, 403)


def test_redaction():
    record = logging.makeLogRecord({"msg": "private\ntext", "path": "hidden", "exc_info": True})
    event = json.loads(JsonFormatter().format(record))
    assert event["event"] == "service" and event["exception"]
    assert "private" not in str(event) and "hidden" not in str(event)
