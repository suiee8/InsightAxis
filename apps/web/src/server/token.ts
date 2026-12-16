import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * The access token the API requires on its key-using and data-changing routes. It lives on the server only: this module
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

export function apiToken(): string | null {
  if (process.env.IA_API_TOKEN) return process.env.IA_API_TOKEN;
  if (cached) return cached;
  for (const f of candidates()) {
    try {
      const v = fs.readFileSync(f, "utf8").trim();
      if (v.length >= 24) return (cached = v);
    } catch {
      /* try the next place */
    }
  }
  return null;
}

/** Headers for a call to the API. Empty when no token is known; the API then answers 401 and the caller says so. */
export function authHeaders(): Record<string, string> {
  const t = apiToken();
  if (!t) return {};
  const headers: Record<string,string> = {"x-ia-token":t};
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
