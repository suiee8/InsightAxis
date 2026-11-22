#!/usr/bin/env node
// No-Docker development runner: installs dependencies on first run, then starts the API
// (uvicorn --reload on :8000) and the web app (next dev on :3000) with prefixed logs.
// Ctrl+C stops both.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const isWin = process.platform === "win32";

function need(cmd, args, hint) {
  const r = spawnSync(cmd, args, { shell: isWin, encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`\n[dev] '${cmd}' was not found. ${hint}\n`);
    process.exit(1);
  }
  return r.stdout.trim();
}

need("uv", ["--version"], "Install uv (it also installs Python 3.13 for you): https://docs.astral.sh/uv/getting-started/installation/");
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 20) {
  console.error(`[dev] Node ${process.versions.node} is too old; use Node 20.9 or newer.`);
  process.exit(1);
}

function run(cmd, args, label) {
  // uv's default 30 s download timeout is too short for the large wheels (numba, polars) on a slow connection.
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: isWin, env: { ...process.env, UV_HTTP_TIMEOUT: process.env.UV_HTTP_TIMEOUT ?? "300" } });
  if (r.status !== 0) {
    console.error(`[dev] ${label} failed`);
    process.exit(r.status ?? 1);
  }
}

if (!fs.existsSync(path.join(root, "node_modules"))) run("npm", ["install"], "npm install");
run("uv", ["sync", "--project", "apps/api"], "uv sync");

const procs = [];
function start(label, cmd, args) {
  const p = spawn(cmd, args, { cwd: root, shell: isWin, env: { ...process.env, FORCE_COLOR: "1" } });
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
  procs.push(p);
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) {
    if (p.exitCode !== null) continue;
    if (isWin) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" });
    else p.kill("SIGTERM");
  }
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

start("api", "uv", ["run", "--project", "apps/api", "uvicorn", "insightaxis_api.main:app", "--reload", "--reload-dir", "apps/api/src", "--host", "127.0.0.1", "--port", "8000"]);
start("web", "npm", ["run", "dev", "--workspace", "@insightaxis/web"]);
console.log("[dev] API  http://localhost:8000/health");
console.log("[dev] Web  http://localhost:3000");
