"""Disposable private Compose test. No live OAuth, outbound network or persistent tenant."""

import http.client
import os
import secrets
import socket
import ssl
import subprocess
import tempfile
from pathlib import Path


def run(*args):
    result = subprocess.run(args, capture_output=True, env=env, timeout=900, check=False)
    if result.returncode:
        # Only stable error categories can leave the subprocess.
        for category in (b"unhealthy", b"not found", b"timed out", b"Permission denied",
                         b"ConnectionRefusedError", b"SSLCertVerificationError", b"AssertionError"):
            if category in result.stderr:
                print("Fixture diagnostic", category.decode())
        raise RuntimeError(
            "Fixture subprocess failed"
        )  # No output, arguments or credentials.
    return result.stdout


def certs():
    openssl = os.environ.get("IA_OPENSSL", "openssl")
    ca = folder / "service_ca.pem"
    key = folder / "ca.key"
    run(
        openssl,
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        key,
        "-out",
        ca,
        "-subj",
        "/CN=Disposable CA",
        "-addext",
        "basicConstraints=critical,CA:TRUE",
        "-addext",
        "keyUsage=critical,keyCertSign,cRLSign",
        "-addext",
        "subjectKeyIdentifier=hash",
    )
    for host in ("api", "web", "egress", "ingress", "localhost"):
        csr = folder / "identity.csr"
        purpose = "clientAuth" if host == "ingress" else "serverAuth"
        config = folder / "extensions"
        config.write_text(
            f"subjectAltName=DNS:{host}\nextendedKeyUsage={purpose}\n"
            "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n"
            "subjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid:always\n",
            encoding="ascii",
        )
        run(
            openssl,
            "req",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            folder / f"{host}_key.pem",
            "-out",
            csr,
            "-subj",
            f"/CN={host}",
        )
        run(
            openssl,
            "x509",
            "-req",
            "-in",
            csr,
            "-CA",
            ca,
            "-CAkey",
            key,
            "-CAcreateserial",
            "-out",
            folder / f"{host}_cert.pem",
            "-days",
            "1",
            "-extfile",
            config,
        )
    # The parent is private (0700). Only selected files are mounted into each unprivileged container.
    for item in folder.glob("*.pem"):
        item.chmod(0o444)


def request(path):
    context = ssl.create_default_context(cafile=str(folder / "service_ca.pem"))
    conn = http.client.HTTPSConnection("localhost", port, context=context, timeout=20)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        return response.status, response.getheader("Strict-Transport-Security")
    finally:
        conn.close()


def verify():
    global stage
    stage = "health"
    assert request("/health") == (200, "max-age=31536000")
    stage = "session"
    assert request("/api/v1/ledger")[0] == 401
    stage = "transport"
    # Only TCP/TLS handshakes on disposable internal listeners. No external destinations.
    run(
        *compose,
        "exec",
        "-T",
        "api",
        "python",
        "-IB",
        "-c",
        """
import socket, ssl
context = ssl.create_default_context(cafile='/run/secrets/service_ca')
for host,port in [('api',8000),('egress',3128)]:
    with socket.create_connection((host,port),timeout=5) as raw:
        with context.wrap_socket(raw,server_hostname=host) as stream:
            assert stream.version() in ('TLSv1.2','TLSv1.3')
            if host == 'egress':
                stream.sendall(b'CONNECT denied.invalid:443 HTTP/1.1\\r\\n\\r\\n')
                assert stream.recv(64).startswith(b'HTTP/1.1 403')
    try:
        with socket.create_connection((host,port),timeout=5) as raw:
            context.wrap_socket(raw,server_hostname='wrong.invalid')
    except ssl.SSLCertVerificationError:
        pass
    else:
        raise RuntimeError('hostname accepted')
    with socket.create_connection((host,port),timeout=5) as raw:
        raw.sendall(b'GET /health HTTP/1.0\\r\\n\\r\\n')
        try:
            assert not raw.recv(64).startswith(b'HTTP/')
        except ConnectionResetError:
            pass
""",
    )
    print(
        "Private TLS, authenticated readiness, anonymous denial and egress restrictions passed"
    )


with tempfile.TemporaryDirectory(prefix="ia-service-test-") as tmp:
    folder = Path(tmp)
    project = "ia-tls-" + secrets.token_hex(5)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("IA_", "GOOGLE_", "COMPOSE_", "NEXT_PUBLIC_"))
        and not k.endswith(("_KEY", "_TOKEN", "_SECRET"))
    }
    env.update(
        IA_HOST="localhost",
        APP_ORIGIN=f"https://localhost:{port}",
        IA_SERVICE_TLS_DIR=tmp,
        IA_TLS_CERT_FILE=str(folder / "localhost_cert.pem"),
        IA_TLS_KEY_FILE=str(folder / "localhost_key.pem"),
        ALLOWED_EMAILS="owner@example.test",
        WORKSPACE_OWNER_EMAIL="owner@example.test",
        GOOGLE_CLIENT_ID="fixture",
        COMPOSE_PARALLEL_LIMIT="1",
    )
    for name in (
        "AUTH_SECRET",
        "GOOGLE_CLIENT_SECRET",
        "IA_API_TOKEN",
        "IA_MASTER_SECRET",
    ):
        env[name] = secrets.token_urlsafe(48)
    certs()
    custom = folder / "isolated.yml"
    custom.write_text(
        f"""services:
  ingress:
    ports: !override ["127.0.0.1:{port}:8443"]
    restart: "no"
  api:
    restart: "no"
  web:
    restart: "no"
  egress:
    restart: "no"
networks:
  uplink:
    internal: true
""",
        encoding="utf8",
    )
    compose = [
        "docker",
        "compose",
        "--env-file",
        os.devnull,
        "-p",
        project,
        "-f",
        "docker-compose.yml",
        "-f",
        "docker-compose.private.yml",
        "-f",
        custom,
    ]
    stage = "configuration"
    try:
        run(*compose, "config", "--quiet")
        stage = "build"
        for service in ("ingress", "egress", "api", "web"):
            stage = "build-" + service
            run(*compose, "build", service)
        stage = "readiness"
        run(*compose, "up", "--no-build", "-d", "--wait", "--wait-timeout", "210")
        stage = "transport"
        verify()
    except (RuntimeError, OSError, subprocess.SubprocessError, AssertionError, http.client.HTTPException):
        print("Private fixture failed during", stage)
        if stage in ("readiness", "transport"):
            for line in run(*compose, "ps", "-a", "--format", "{{.Service}} {{.State}} {{.Health}}").splitlines():
                if line.split() and line.split()[0] in {b"web", b"api", b"ingress", b"egress"}:
                    print(line.decode())
        raise SystemExit(1) from None
    finally:
        run(*compose, "down", "--volumes", "--rmi", "local")
