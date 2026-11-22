// Runs the production web build after `npm run build` and staging, reachable from this machine only.
// The standalone server answers on every network interface unless HOSTNAME says otherwise.
import { spawn } from "node:child_process";
import path from "node:path";

const server = path.resolve(import.meta.dirname, "..", "apps", "web", ".next", "standalone", "apps", "web", "server.js");
const child = spawn(process.execPath, [server], {
  stdio: "inherit",
  env: { ...process.env, HOSTNAME: process.env.HOSTNAME ?? "127.0.0.1", PORT: process.env.PORT ?? "3000" },
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
