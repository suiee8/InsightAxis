// The API's access token for test scripts that call it directly (the browser never has it).
// Order: IA_API_TOKEN, the file next to a local API, then the running Docker container.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

function find() {
  if (process.env.IA_API_TOKEN) return process.env.IA_API_TOKEN;
  for (const f of ["apps/api/data/api.token", "data/api.token"]) if (fs.existsSync(f)) return fs.readFileSync(f, "utf8").trim();
  try {
    return execFileSync("docker", ["exec", "insightaxis-api-1", "cat", "/secrets/api.token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export const TOKEN = find();
export const nativeFetch = globalThis.fetch;

/** From here on, every fetch to the API host carries the token. Calls to anything else are untouched. */
export function authFetchFor(api) {
  globalThis.fetch = (url, init = {}) => (String(url).startsWith(api) ? nativeFetch(url, { ...init, headers: { "x-ia-token": TOKEN, ...init.headers } }) : nativeFetch(url, init));
}
