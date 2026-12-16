// TLS is the only network listener. Next's HTTP server stays on process-local loopback.
const {readFileSync} = require("node:fs");
const tls = require("node:tls");
const net = require("node:net");

if (process.env.APP_MODE !== "private-host" ||
    process.env.IA_INTERNAL_API_URL !== "https://api:8000" ||
    process.env.HTTPS_PROXY !== "https://egress:3128" ||
    process.env.NODE_EXTRA_CA_CERTS !== "/run/secrets/service_ca" ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
  throw new Error("Invalid private service transport");
}
process.env.HOSTNAME = "127.0.0.1";
process.env.PORT = "3000";
const read = name => readFileSync("/run/secrets/" + name);
const server = tls.createServer({
  cert: read("web_cert"), key: read("web_key"), ca: read("service_ca"),
  minVersion: "TLSv1.2", requestCert: true, rejectUnauthorized: true,
  handshakeTimeout: 5000,
}, client => {
  if (!client.authorized || client.getPeerX509Certificate()?.checkHost("ingress", {
    subject: "never", wildcards: false,
  }) !== "ingress") {
    client.destroy();
    return;
  }
  const local = net.createConnection({host: "127.0.0.1", port: 3000});
  const close = () => { local.destroy(); client.destroy(); };
  for (const socket of [local, client]) {
    socket.on("error", close);
    socket.on("close", close);
    socket.setTimeout(135000, close);
  }
  client.pipe(local).pipe(client);
});
server.maxConnections = 256;
require("/app/apps/web/server.js");
server.listen(3443, "0.0.0.0");
