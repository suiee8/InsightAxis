import fs from "node:fs";
import path from "node:path";

/**
 * The access token the API requires on its key-using and data-changing routes. It lives on the server only: this module
 * is imported by route handlers and the alert loop, never by client code. It comes from IA_API_TOKEN, or from the file
 * the API wrote (IA_API_TOKEN_FILE; in Docker a volume shared read-only with this container).
 */
let cached: string | null = null;

function candidates(): string[] {
  const out: string[] = [];
  if (process.env.IA_API_TOKEN_FILE) out.push(process.env.IA_API_TOKEN_FILE);
  if (process.env.IA_DATA_DIR) out.push(path.join(process.env.IA_DATA_DIR, "api.token"));
  // Without Docker the API keeps its files in <repo>/data. The web server runs from the repo root (npm start) or from apps/web (npm run dev).
  out.push(path.join(process.cwd(), "data", "api.token"), path.join(process.cwd(), "..", "..", "data", "api.token"));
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
  return t ? { "x-ia-token": t } : {};
}

export function resetTokenCache(): void {
  cached = null;
}
