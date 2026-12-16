# Private service transport

Use the base Compose file plus docker-compose.private.yml on one trusted
host. The base file alone is a local development mode with plaintext links.
Never publish an internal port or use local mode to work around a certificate
or readiness failure. Keep the private listener behind an authenticated
tunnel or VPN. There is no recorder listener in this design.

## Provisioning

Keep the existing public TLS pair in IA_TLS_CERT_FILE and IA_TLS_KEY_FILE.
Set IA_SERVICE_TLS_DIR to a protected directory **outside the checkout**.
Use a dedicated, tightly controlled private issuer. Supply PEM files directly
in that directory. Do not mount the issuer's signing key. The workloads
need separate keys and identities. Do not reuse any pair or issue wildcard
certificates. Include intermediates with each leaf if needed.

| Files | Required DNS SAN and use | Reader |
|---|---|---|
| service_ca.pem | Public trust anchors for this installation | Ingress, web, API |
| ingress_cert.pem and ingress_key.pem | ingress, client authentication | Ingress UID 1000 |
| web_cert.pem and web_key.pem | web, server authentication | Web UID 1000 |
| api_cert.pem and api_key.pem | api, server authentication | API UID 10001 |
| egress_cert.pem and egress_key.pem | egress, server authentication | Gateway UID 65534 |

Use OS permissions or managed secret injection to grant read access to
the designated container only. Validate this with the deployed runtime.
The internal CA also joins web and Python outbound trust. Compromise of that
issuer could compromise external connections. Protect it like a production
root, restrict issuance to these names and monitor renewal. Never disable
hostname checks. For planned rotation distribute overlapping trust first,
replace each pair, recreate affected containers, verify the new connections,
then remove retired trust. On suspected compromise isolate first and reissue
from a clean issuer.

## Expected flows

- The private ingress verifies the web certificate for web on port 3443.
  The web listener verifies the client chain and ingress SAN. Only the
  loopback Next listener inside the same container accepts plaintext.
- The web tier uses HTTPS for api on port 8000 plus per-request HMAC,
  nonce and session checks. Private API readiness verifies its own HTTPS
  endpoint. The client cannot downgrade the Docker service URL to HTTP.
- Both tiers use an HTTPS CONNECT proxy on egress port 3128. Destination
  TLS remains end to end. The proxy only permits the configured hosts and
  ports, rejects non-public addresses and connects to the checked address.
  Application containers have no uplink. The ingress network and gateway
  are separate trust boundaries. Enforce host firewall rules independently.
- The optional local cache profile is outside private deployment. Do not
  enable it or add extra services without equivalent transport checks.

## Verification and failure handling

Run `python scripts/security/private_stack.py` with Docker Compose and OpenSSL
available. It uses throwaway identities, a fresh project, a loopback listener
and disconnected outbound network. It checks authenticated readiness, anonymous
refusal, a denied destination, wrong hostnames and plaintext refusal. It
removes only its generated project, certificates, images and test volumes.

Before rolling out, verify the deployed certificate chain and expiry, Google
callback, issuer restrictions, gateway connectivity, account removal and
monitoring. Failure to load a certificate, establish an authenticated channel
or verify readiness means the deployment stays offline. Investigate certificate
names, trust, file permissions and proxy environment before retrying. Never
include secrets, full headers, endpoint parameters or private responses in logs.
