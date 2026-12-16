#!/usr/bin/env node
// Local stack runner. Preview builds the standalone web app before starting it.
// Ctrl+C stops both.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const preview = process.argv.includes("--preview");
const mode = preview ? "preview" : "dev";
const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
if (!((nodeMajor === 22 && nodeMinor >= 12) || nodeMajor === 24 || nodeMajor >= 26)) {
  console.error(`[${mode}] Node ${process.versions.node} is unsupported. Use Node.js 24 LTS.`);
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, "..");
const webDir = path.join(root, "apps", "web");
const isWin = process.platform === "win32";

function need(cmd, args, hint) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`\n[${mode}] '${cmd}' was not found. ${hint}\n`);
    process.exit(1);
  }
  return r.stdout.trim();
}

need("uv", ["--version"], "Install uv (it also installs Python 3.13 for you): https://docs.astral.sh/uv/getting-started/installation/");

function run(cmd, args, label, env = {}) {
  // uv's default 30 s download timeout is too short for the large wheels (numba, polars) on a slow connection.
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: isWin && cmd === "npm", env: { ...process.env, UV_HTTP_TIMEOUT: process.env.UV_HTTP_TIMEOUT ?? "300", ...env } });
  if (r.status !== 0) {
    console.error(`[${mode}] ${label} failed`);
    process.exit(r.status ?? 1);
  }
}

const next = path.join(root, "node_modules", "next", "dist", "bin", "next");
if (!fs.existsSync(next)) run("npm", ["ci", "--no-audit", "--no-fund"], "npm ci");
const venv = path.join(root, "apps", "api", ".venv");
const python = path.join(venv, isWin ? "Scripts/python.exe" : "bin/python");
if (!process.env.UV_PROJECT_ENVIRONMENT && fs.existsSync(venv) && !fs.existsSync(python)) {
  console.log(`[${mode}] Repairing the incomplete project Python environment.`);
  run("uv", ["venv", "--allow-existing", "--python", "3.13", "apps/api/.venv"], "uv venv");
}
run("uv", ["sync", "--locked", "--project", "apps/api"], "uv sync");
const phase12 = path.join(root, "data", "phase12");
const replayAvailable = process.env.IA_PHASE12_REPLAY !== "0" &&
  fs.existsSync(path.join(phase12, "engine", "source-revision")) &&
  await fetch("http://127.0.0.1:8012/health", { redirect:"error", signal: AbortSignal.timeout(1200) })
    .then((response) => response.ok).catch(() => false);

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
const loopback = "127.0.0.1";
const publicHost = preview ? loopback : "localhost";
const apiUrl = `http://${publicHost}:${apiPort}`;
const webUrl = `http://${publicHost}:${webPort}`;
const corsOrigins = [process.env.IA_CORS_ORIGINS, `http://localhost:${webPort}`, `http://${loopback}:${webPort}`]
  .filter(Boolean).join(",");

const webEnv = {
  IA_DEV_WEB_PORT: String(webPort),
  IA_INTERNAL_API_URL: `http://${loopback}:${apiPort}`,
  IA_PHASE12_DIR: phase12,
  IA_PHASE12_REPLAY: process.env.IA_PHASE12_REPLAY ?? "1",
  ...(process.env.APP_MODE==="demo" ? {} : {
    IA_API_TOKEN_FILE: process.env.IA_API_TOKEN_FILE ?? path.resolve(root, process.env.IA_DATA_DIR ?? "data", "api.token"),
  }),
  NEXT_PUBLIC_IA_ARCHIVE_REPLAY: replayAvailable ? "1" : process.env.NEXT_PUBLIC_IA_ARCHIVE_REPLAY,
};

if (preview) {
  Object.assign(webEnv, { NODE_ENV: "production", HOSTNAME: loopback, PORT: String(webPort), APP_ORIGIN: process.env.APP_ORIGIN ?? webUrl });
  run(process.execPath, [next, "build", webDir], "production build", webEnv);
  run(process.execPath, ["scripts/stage-standalone.mjs"], "standalone staging");
}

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

// Do not attach a current web server to an older bearer-only API.
{
  const reload = preview ? [] : ["--reload", "--reload-dir", "apps/api/src"];
  start("api", "uv", ["run", "--locked", "--project", "apps/api", "uvicorn", "insightaxis_api.main:app", "--no-access-log", "--no-proxy-headers", "--ws-max-size", "4096", "--ws-max-queue", "16", ...reload, "--host", loopback, "--port", String(apiPort)], {
    IA_CORS_ORIGINS: corsOrigins,
  });
}
const webArgs = preview
  ? ["scripts/start-web.mjs"]
  : [next, "dev", webDir, "--hostname", loopback, "--port", String(webPort)];
start("web", process.execPath, webArgs, webEnv);
console.log(`[${mode}] API  ${apiUrl}/health`);
console.log(`[${mode}] Web  ${webUrl}`);
