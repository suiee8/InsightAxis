"""Start the private listener with verified service TLS and no plaintext fallback."""

import os
import ssl
import tempfile
from pathlib import Path

import uvicorn

if os.environ.get("APP_MODE") != "private-host" or any(
    os.environ.get(name) != "https://egress:3128" for name in ("IA_EGRESS_PROXY", "HTTPS_PROXY")
):
    raise RuntimeError("Invalid private service transport")

# aiohttp uses the same verifying context for the CONNECT proxy and final HTTPS origin.
root = Path("/run/secrets")
public = ssl.get_default_verify_paths().cafile
if not public:
    raise RuntimeError("Missing system trust bundle")
with tempfile.NamedTemporaryFile(mode="wb", delete=False, suffix=".pem") as bundle:
    bundle.write(Path(public).read_bytes() + b"\n" + (root / "service_ca").read_bytes())
os.environ["SSL_CERT_FILE"] = bundle.name
uvicorn.run(
    "insightaxis_api.main:app", host="0.0.0.0", port=8000,
    ssl_certfile=str(root / "api_cert"), ssl_keyfile=str(root / "api_key"),
    access_log=False, proxy_headers=False, ws_max_size=4096, ws_max_queue=16,
)
