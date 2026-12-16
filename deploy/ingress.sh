#!/bin/sh
set -eu
umask 077
case "${1:-}" in
  local)
    echo 'server web:3000 resolve;' > /tmp/upstream.conf
    echo 'proxy_pass http://application;' > /tmp/transport.conf
    cat > /tmp/listener.conf <<'EOF'
listen 3000;
set $authority "";
if ($http_host ~* "^(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$") { set $authority $http_host; }
if ($authority = "") { return 403; }
EOF
    ;;
  private)
    echo 'server web:3443 resolve;' > /tmp/upstream.conf
    cat > /tmp/transport.conf <<'EOF'
proxy_pass https://application;
proxy_ssl_name web;
proxy_ssl_server_name on;
proxy_ssl_protocols TLSv1.2 TLSv1.3;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /run/secrets/service_ca;
proxy_ssl_certificate /run/secrets/ingress_cert;
proxy_ssl_certificate_key /run/secrets/ingress_key;
EOF
    case "${IA_HOST:-}" in
      ''|*[!a-zA-Z0-9.-]*|.*|*..*|*.) exit 64 ;;
    esac
    test "${#IA_HOST}" -le 253
    cat > /tmp/listener.conf <<EOF
listen 8443 ssl;
ssl_certificate /run/secrets/tls_cert;
ssl_certificate_key /run/secrets/tls_key;
ssl_protocols TLSv1.2 TLSv1.3;
if (\$host != "$IA_HOST") { return 403; }
if (\$http_host = "") { return 403; }
set \$authority "$IA_HOST";
add_header Strict-Transport-Security "max-age=31536000" always;
proxy_hide_header Strict-Transport-Security;
EOF
    ;;
  *) exit 64 ;;
esac
exec nginx -e stderr -c /ingress.conf -g 'daemon off;'
