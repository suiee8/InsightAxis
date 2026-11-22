/**
 * Browser requests that change something must come from this site. A page on another origin can send a simple
 * cross-site POST, so require an Origin header whose host is ours. Calls without an Origin header (curl, server
 * to server) are not browser requests and are allowed.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return req.headers.get("sec-fetch-site") === null || req.headers.get("sec-fetch-site") === "same-origin";
  const host = req.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** What the browser may reach on the API through the settings proxy. Completions are not on the list. */
const ALLOWED: { re: RegExp; methods: string[] }[] = [
  { re: /^ai\/presets$/, methods: ["GET"] },
  { re: /^ai\/status$/, methods: ["GET"] },
  { re: /^ai\/chain$/, methods: ["PUT"] },
  { re: /^ai\/providers$/, methods: ["GET", "POST"] },
  { re: /^ai\/providers\/[a-f0-9]{8,32}$/, methods: ["PATCH", "DELETE"] },
  { re: /^ai\/providers\/[a-f0-9]{8,32}\/test$/, methods: ["POST"] },
  { re: /^ai\/providers\/[a-f0-9]{8,32}\/models$/, methods: ["GET"] },
  { re: /^verdicts$/, methods: ["GET"] },
  { re: /^verdicts\/[A-Za-z0-9-]{8,64}$/, methods: ["GET"] },
];

export function allowedProxy(path: string, method: string): boolean {
  return ALLOWED.some((a) => a.re.test(path) && a.methods.includes(method));
}
