"""Encryption of provider API keys at rest.

AES-256-GCM. The key comes from a master secret through HKDF. The provider id is the associated data, so a
ciphertext copied onto another provider row does not decrypt. The master secret is ``IA_MASTER_SECRET`` when set.
Otherwise a random one is created once in the data directory (mode 0600 where the OS supports it). In that case
the key file sits beside the database, so encryption protects a copied database file but not a copied data
directory. Set ``IA_MASTER_SECRET`` and keep it outside the data volume for the stronger setup.
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

MIN_SECRET_CHARS = 16
_VERSION = b"\x01"
_NONCE = 12


class KeyDecryptError(Exception):
    """The stored key cannot be decrypted (wrong master secret, damaged value, or moved row)."""


class KeyBox:
    def __init__(self, secret: bytes) -> None:
        if len(secret) < MIN_SECRET_CHARS:
            raise ValueError(f"master secret must be at least {MIN_SECRET_CHARS} bytes")
        self._aead = AESGCM(
            HKDF(
                algorithm=hashes.SHA256(), length=32, salt=b"insightaxis.ai.keys.v1", info=b"provider-key"
            ).derive(secret)
        )

    def encrypt(self, provider_id: str, plaintext: str) -> bytes:
        nonce = os.urandom(_NONCE)
        return _VERSION + nonce + self._aead.encrypt(nonce, plaintext.encode(), provider_id.encode())

    def decrypt(self, provider_id: str, blob: bytes) -> str:
        if len(blob) < 1 + _NONCE + 16 or blob[:1] != _VERSION:
            raise KeyDecryptError("unsupported key format")
        try:
            return self._aead.decrypt(blob[1 : 1 + _NONCE], blob[1 + _NONCE :], provider_id.encode()).decode()
        except InvalidTag:
            raise KeyDecryptError("key cannot be decrypted") from None


def load_master_secret(env_value: str | None, data_dir: Path) -> bytes:
    """The configured secret, or a generated one kept in ``data_dir/master.key``."""
    if env_value:
        if len(env_value) < MIN_SECRET_CHARS:
            raise ValueError(f"IA_MASTER_SECRET must be at least {MIN_SECRET_CHARS} characters")
        return env_value.encode()
    path = data_dir / "master.key"
    if path.is_symlink() or path.resolve()!=path.absolute() or (path.exists() and not path.is_file()):
        raise ValueError("Unsafe master key location")
    if path.exists():
        return path.read_text().strip().encode()
    data_dir.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(value)
    return value.encode()
