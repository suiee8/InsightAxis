"""Offline operational snapshot. Never mount research or recorder volumes here."""

import argparse
import os
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

FILES = ("ai.sqlite", "ledger.sqlite")
MAGIC = b"IAOPS1"
LIMIT = 256 * 1024 * 1024


def checked(path: Path):
    if path.absolute() != path.resolve() or path.is_symlink():
        raise ValueError
    return path


def verify(db):
    db.execute("PRAGMA trusted_schema=OFF")
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError


def readonly(path):
    return closing(sqlite3.connect(checked(path).as_uri() + "?mode=ro&immutable=1", uri=True))


def snapshot(source: Path, archive: Path, key: bytes):
    checked(source)
    payload = bytearray()
    for name in FILES:
        path = checked(source / name)
        if not 0 < path.stat().st_size <= LIMIT or not path.is_file() or path.stat().st_nlink != 1:
            raise ValueError
        if any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-journal", "-shm")):
            raise ValueError
        with readonly(path) as db, closing(sqlite3.connect(":memory:")) as copy:
            db.backup(copy)
            verify(copy)
            data = copy.serialize()
        if len(data) > LIMIT:
            raise ValueError
        payload.extend(len(data).to_bytes(8, "big"))
        payload.extend(data)
    nonce = secrets.token_bytes(12)
    ciphertext = AESGCM(key).encrypt(nonce, bytes(payload), MAGIC)
    with checked(archive).open("xb") as out:
        out.write(MAGIC + nonce + ciphertext)
        out.flush()
        os.fsync(out.fileno())


def restore(archive: Path, destination: Path, key: bytes):
    if checked(archive).stat().st_size > len(FILES) * (LIMIT + 8) + 34:
        raise ValueError
    raw = archive.read_bytes()
    if not raw.startswith(MAGIC):
        raise ValueError
    payload = AESGCM(key).decrypt(raw[6:18], raw[18:], MAGIC)
    checked(destination).mkdir(mode=0o700)
    offset = 0
    for name in FILES:
        size = int.from_bytes(payload[offset : offset + 8], "big")
        offset += 8
        if not 0 < size <= LIMIT or offset + size > len(payload):
            raise ValueError
        path = destination / name
        with path.open("xb") as out:
            out.write(payload[offset : offset + size])
            out.flush()
            os.fsync(out.fileno())
        with readonly(path) as db:
            verify(db)
        offset += size
    if offset != len(payload):
        raise ValueError


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("snapshot", "restore"))
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        secret = bytes.fromhex(os.environ["IA_BACKUP_KEY"])
        if len(secret) != 32 or len(set(secret)) < 12:
            raise ValueError
        (snapshot if args.operation == "snapshot" else restore)(args.source, args.destination, secret)
    except Exception:
        raise SystemExit("Operation failed. Quarantine any partial output and check the runbook.") from None
    print("Operational snapshot operation succeeded for two databases.")
