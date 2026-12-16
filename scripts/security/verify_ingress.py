"""Exercise the private TLS listener with ephemeral credentials and no external network."""

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

image, client = sys.argv[1:]
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    openssl = os.environ.get("IA_OPENSSL", "openssl")
    subprocess.run(
        [
            openssl,
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-keyout",
            str(root / "tls_key"),
            "-out",
            str(root / "tls_cert"),
            "-subj",
            "/CN=private.example.test",
            "-addext",
            "subjectAltName=DNS:private.example.test",
        ],
        check=True,
        stderr=subprocess.DEVNULL,
    )
    # The isolated listener check never reaches an upstream. The full
    # transport test uses distinct client and server identities.
    for target in ("service_ca", "ingress_cert", "ingress_key"):
        source = "tls_key" if target.endswith("key") else "tls_cert"
        (root / target).write_bytes((root / source).read_bytes())
    # Bind only this synthetic certificate pair for the lifetime of this test.
    uid, gid = (1000, 1000) if os.name == "nt" else (os.getuid(), os.getgid())
    options = [
        "--network",
        "none",
        "--read-only",
        "--cap-drop",
        "ALL",
        "--user",
        f"{uid}:{gid}",
        "--tmpfs",
        f"/tmp:uid={uid},gid={gid},noexec,nosuid,size=24m",
    ]
    cid = subprocess.check_output(
        [
            "docker",
            "run",
            "-d",
            "--rm",
            *options,
            "-e",
            "IA_HOST=private.example.test",
            "-v",
            f"{root}:/run/secrets:ro",
            image,
            "private",
        ],
        text=True,
    ).strip()
    try:
        time.sleep(1)
        subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--network",
                f"container:{cid}",
                "--read-only",
                "-v",
                f"{root / 'tls_cert'}:/ca.crt:ro",
                client,
                "python",
                "-IB",
                "-c",
                """
import socket, ssl, http.client
context = ssl.create_default_context(cafile='/ca.crt')
for host, expected in [('other.example.test', 403), ('private.example.test', 413)]:
    with socket.create_connection(('127.0.0.1', 8443), timeout=5) as raw:
        with context.wrap_socket(raw, server_hostname='private.example.test') as conn:
            conn.sendall(f'POST / HTTP/1.1\\r\\nHost: {host}\\r\\nContent-Length: 3000000\\r\\n\\r\\n'.encode())
            response = http.client.HTTPResponse(conn)
            response.begin()
            assert response.status == expected, response.status
            assert response.getheader('Strict-Transport-Security') == 'max-age=31536000'
""",
            ],
            check=True,
        )
    finally:
        subprocess.run(["docker", "stop", cid], check=True, stdout=subprocess.DEVNULL)
print("Verified private TLS, host rejection, body limit and HSTS")
