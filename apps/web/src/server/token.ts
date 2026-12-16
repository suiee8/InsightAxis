import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Shared HMAC key required for internal requests. It lives on the server only: this module
 * is imported by route handlers and the alert loop, never by client code. It comes from IA_API_TOKEN, or from the file
 * the API wrote (IA_API_TOKEN_FILE; in Docker a volume shared read-only with this container).
 */
export const identity = new AsyncLocalStorage<string>();
let cached: string | null = null;

function candidates(): string[] {
  const out: string[] = [];
  if (process.env.IA_API_TOKEN_FILE) out.push(process.env.IA_API_TOKEN_FILE);
  if (process.env.IA_DATA_DIR) out.push(path.join(process.env.IA_DATA_DIR, "api.token"));
  return out;
}

function regularFile(file: string): boolean {
  let current = path.resolve(file);
  if (!fs.lstatSync(current).isFile()) return false;
  while (current !== path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) return false;
    current = path.dirname(current);
  }
  return true;
}

export function apiToken(): string | null {
  if (process.env.IA_API_TOKEN) return process.env.IA_API_TOKEN;
  if (cached) return cached;
  for (const f of candidates()) {
    try {
      if (!regularFile(f)) continue;
      const v = fs.readFileSync(f, "utf8").trim();
      if (v.length >= 24) return (cached = v);
    } catch {
      /* try the next place */
    }
  }
  return null;
}

/** Authenticated actor metadata. The signing key is never included. */
export function authHeaders(): Record<string, string> {
  const t = apiToken();
  if (!t) return {};
  const headers: Record<string,string> = {};
  if (process.env.APP_MODE === "private-host") {
    const actor=identity.getStore();
    if (actor==="worker") headers["x-ia-worker"]=createHmac("sha256",process.env.AUTH_SECRET!).update("worker:v1").digest("hex");
    else if (actor) headers["x-ia-session"]=actor;
  }
  return headers;
}

export function resetTokenCache(): void {
  cached = null;
}

/** Only the web tier holds the signing key. Never forward it or follow redirects. */
export async function internalFetch(transport: typeof fetch, input: string | URL, init: RequestInit) {
  const url = new URL(input);
  const privateNetwork = process.env.APP_MODE === "private-host" &&
    (process.env.IA_ENV === "production" || url.hostname === "api");
  if ((privateNetwork && url.origin !== "https://api:8000") ||
      !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]", "api"].includes(url.hostname) ||
      url.username || url.password || url.hash ||
      url.origin !== new URL(process.env.IA_INTERNAL_API_URL ?? "http://localhost:8000").origin) {
    throw new Error("Invalid internal API destination.");
  }
  const headers = new Headers(init.headers);
  headers.delete("x-ia-token");
  const key = apiToken();
  if (key) {
    if (init.body != null && typeof init.body !== "string") throw new Error("Expected a JSON string.");
    const at = String(Math.floor(Date.now()/1000));
    const nonce = randomBytes(16).toString("hex");
    const digest = createHash("sha256").update(init.body ?? "").digest("hex");
    const canonical = ["ia1", at, nonce, init.method ?? "GET", url.pathname + url.search, digest,
      ...["x-ia-session", "x-ia-worker", "x-ia-proof"].map(name => headers.get(name) ?? "")].join("\n");
    headers.set("x-ia-at", at);
    headers.set("x-ia-nonce", nonce);
    headers.set("x-ia-digest", digest);
    headers.set("x-ia-signature", createHmac("sha256",key).update(canonical).digest("hex"));
  }
  return transport(input, {...init, headers, redirect:"error"});
}
