#!/usr/bin/env node
// No-Docker development runner: installs dependencies on first run, then starts the API
// (uvicorn --reload) and the web app (next dev) on available loopback ports.
// Ctrl+C stops both.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
if (!((nodeMajor === 22 && nodeMinor >= 12) || nodeMajor === 24 || nodeMajor >= 26)) {
  console.error(`[dev] Node ${process.versions.node} is unsupported. Use Node.js 24 LTS.`);
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, "..");
const isWin = process.platform === "win32";

function need(cmd, args, hint) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`\n[dev] '${cmd}' was not found. ${hint}\n`);
    process.exit(1);
  }
  return r.stdout.trim();
}

need("uv", ["--version"], "Install uv (it also installs Python 3.13 for you): https://docs.astral.sh/uv/getting-started/installation/");

function run(cmd, args, label) {
  // uv's default 30 s download timeout is too short for the large wheels (numba, polars) on a slow connection.
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: isWin && cmd === "npm", env: { ...process.env, UV_HTTP_TIMEOUT: process.env.UV_HTTP_TIMEOUT ?? "300" } });
  if (r.status !== 0) {
    console.error(`[dev] ${label} failed`);
    process.exit(r.status ?? 1);
  }
}

const next = path.join(root, "node_modules", "next", "dist", "bin", "next");
if (!fs.existsSync(next)) run("npm", ["ci", "--no-audit", "--no-fund"], "npm ci");
const venv = path.join(root, "apps", "api", ".venv");
const python = path.join(venv, isWin ? "Scripts/python.exe" : "bin/python");
if (!process.env.UV_PROJECT_ENVIRONMENT && fs.existsSync(venv) && !fs.existsSync(python)) {
  console.log("[dev] Repairing the incomplete project Python environment.");
  run("uv", ["venv", "--allow-existing", "--python", "3.13", "apps/api/.venv"], "uv venv");
}
run("uv", ["sync", "--locked", "--project", "apps/api"], "uv sync");

async function availablePort(first) {
  for (let port = first; port < first + 10; port++) {
    const available = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", (error) => {
        if (error.code === "EADDRINUSE") resolve(false);
        else reject(error);
      });
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (available) return port;
  }
  throw new Error(`No loopback port is available from ${first} through ${first + 9}.`);
}

const [apiPort, webPort] = await Promise.all([availablePort(8000), availablePort(3000)]);
const apiUrl = `http://localhost:${apiPort}`;
const webUrl = `http://localhost:${webPort}`;
const corsOrigins = [process.env.IA_CORS_ORIGINS, webUrl, `http://127.0.0.1:${webPort}`].filter(Boolean).join(",");

const procs = [];
function start(label, cmd, args, env) {
  const p = spawn(cmd, args, {
    cwd: root,
    detached: !isWin,
    env: { ...process.env, ...env },
  });
  const prefix = (chunk) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .forEach((line) => console.log(`[${label}] ${line}`));
  p.stdout.on("data", prefix);
  p.stderr.on("data", prefix);
  p.on("exit", (code) => {
    console.log(`[${label}] exited with code ${code}`);
    shutdown(code ?? 0);
  });
  p.on("error", (error) => {
    console.error(`[${label}] ${error.message}`);
    shutdown(1);
  });
  procs.push(p);
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) {
    if (!p.pid) continue;
    if (isWin) {
      if (p.exitCode === null) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      // npm and uv may leave children running if only the immediate process is signaled.
      try {
        process.kill(-p.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") console.error(`[dev] Could not stop process group ${p.pid}: ${error.message}`);
      }
    }
  }
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

start("api", "uv", ["run", "--locked", "--project", "apps/api", "uvicorn", "insightaxis_api.main:app", "--reload", "--reload-dir", "apps/api/src", "--host", "127.0.0.1", "--port", String(apiPort)], {
  IA_CORS_ORIGINS: corsOrigins,
});
start("web", process.execPath, [next, "dev", path.join(root, "apps", "web"), "--hostname", "127.0.0.1", "--port", String(webPort)], {
  IA_DEV_WEB_PORT: String(webPort),
  IA_INTERNAL_API_URL: `http://127.0.0.1:${apiPort}`,
  NEXT_PUBLIC_API_URL: apiUrl,
  NEXT_PUBLIC_RELAY_WS_URL: `ws://localhost:${apiPort}`,
});
console.log(`[dev] API  ${apiUrl}/health`);
console.log(`[dev] Web  ${webUrl}`);
