"""Web Push: VAPID (RFC 8292) and message encryption with aes128gcm (RFC 8291).

Written with ``cryptography`` only. The tests decrypt what this produces with the independent ``http_ece``
reference implementation and verify the VAPID signature.
"""

from __future__ import annotations

import base64
import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

#: Push services the browsers use. The endpoint comes from the browser, so it is checked before the server posts to it.
PUSH_HOSTS = (
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    ".push.services.mozilla.com",
    ".notify.windows.com",
    ".push.apple.com",
    "web.push.apple.com",
)
RECORD_SIZE = 4096
MAX_PAYLOAD = 3000  # one record is 4096 bytes; the header, delimiter and tag take about 100 of them


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def endpoint_allowed(endpoint: str, extra_hosts: tuple[str, ...] = ()) -> bool:
    try:
        u = urlsplit(endpoint)
        host = (u.hostname or "").lower()
        if u.port not in (None,443) or u.fragment or "\\" in endpoint or any(ord(c)<33 for c in endpoint):
            return False
    except ValueError:
        return False
    if u.scheme != "https" or not host or u.username is not None or u.password is not None:
        return False
    return any(host == h or (h.startswith(".") and host.endswith(h)) for h in (*PUSH_HOSTS, *extra_hosts))


@dataclass(frozen=True)
class Vapid:
    private: ec.EllipticCurvePrivateKey
    subject: str

    @property
    def public_key(self) -> str:
        """The application server key the browser needs, base64url of the uncompressed point."""
        raw = self.private.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
        return b64u(raw)

    def authorization(self, endpoint: str, now: float | None = None) -> str:
        u = urlsplit(endpoint)
        head = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
        exp = int((time.time() if now is None else now) + 12 * 3600)
        claims = b64u(
            json.dumps(
                {"aud": f"{u.scheme}://{u.netloc}", "exp": exp, "sub": self.subject}, separators=(",", ":")
            ).encode()
        )
        msg = f"{head}.{claims}".encode()
        r, s = decode_dss_signature(self.private.sign(msg, ec.ECDSA(hashes.SHA256())))
        sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
        return f"vapid t={head}.{claims}.{b64u(sig)}, k={self.public_key}"


def load_vapid(path: Path, subject: str) -> Vapid:
    """The server's push identity, created once and kept beside the database (mode 0600)."""
    if path.exists():
        key = serialization.load_pem_private_key(path.read_bytes(), None)
        if not isinstance(key, ec.EllipticCurvePrivateKey):
            raise ValueError("vapid key is not an EC key")
        return Vapid(key, subject)
    path.parent.mkdir(parents=True, exist_ok=True)
    # Web Push requires P-256 (RFC 8292 section 2). Keep this exception specific to this call.
    # nosemgrep: python.cryptography.security.insufficient-ec-key-size.insufficient-ec-key-size
    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(pem)
    return Vapid(key, subject)


def encrypt(
    payload: bytes,
    p256dh: str,
    auth: str,
    *,
    salt: bytes | None = None,
    ephemeral: ec.EllipticCurvePrivateKey | None = None,
) -> bytes:
    """RFC 8291 aes128gcm body for one push message. ``salt`` and ``ephemeral`` are for tests only."""
    if len(payload) > MAX_PAYLOAD:
        raise ValueError("the push payload is too large")
    ua_pub_raw, auth_secret = unb64u(p256dh), unb64u(auth)
    if len(ua_pub_raw) != 65 or ua_pub_raw[0] != 4 or len(auth_secret) != 16:
        raise ValueError("bad subscription keys")
    ua_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub_raw)
    # Web Push requires P-256 (RFC 8291 section 3.1). Keep this exception specific to this call.
    # nosemgrep: python.cryptography.security.insufficient-ec-key-size.insufficient-ec-key-size
    eph = ephemeral or ec.generate_private_key(ec.SECP256R1())
    as_pub_raw = eph.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    shared = eph.exchange(ec.ECDH(), ua_pub)
    ikm = HKDF(hashes.SHA256(), 32, auth_secret, b"WebPush: info\x00" + ua_pub_raw + as_pub_raw).derive(
        shared
    )
    salt = salt or os.urandom(16)
    cek = HKDF(hashes.SHA256(), 16, salt, b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(hashes.SHA256(), 12, salt, b"Content-Encoding: nonce\x00").derive(ikm)
    cipher = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)
    return salt + RECORD_SIZE.to_bytes(4, "big") + bytes([len(as_pub_raw)]) + as_pub_raw + cipher


def request_headers(
    vapid: Vapid, endpoint: str, *, ttl: int = 3600, urgency: str = "normal"
) -> dict[str, str]:
    return {
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        "ttl": str(ttl),
        "urgency": urgency,
        "authorization": vapid.authorization(endpoint),
    }
