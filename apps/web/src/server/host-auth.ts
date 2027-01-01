import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type webcrypto } from "node:crypto";
import type { NextResponse } from "next/server";

export const SESSION_COOKIE = "__Host-ia-session";
export const LOGIN_COOKIE = "__Host-ia-login";
const now = () => Math.floor(Date.now()/1000);
const b64 = (s: string) => Buffer.from(s, "base64url");
const random = () => randomBytes(32).toString("base64url");

export function privateConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const secret = process.env.AUTH_SECRET;
  const rawOrigin = process.env.APP_ORIGIN;
  const allowed = new Set((process.env.ALLOWED_EMAILS ?? "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean));
  if ([...allowed].some(email=>!/^\S+@[^@\s]+$/.test(email) || email.includes("*"))) throw new Error("Invalid email allow-list.");
  if (!clientId || !clientSecret || !secret || secret.length < 32 || !rawOrigin || !allowed.size) {
    throw new Error("Private sign-in configuration is incomplete.");
  }
  const origin = new URL(rawOrigin);
  if (origin.protocol !== "https:" || origin.origin !== rawOrigin || origin.username || origin.password) {
    throw new Error("APP_ORIGIN must be an HTTPS origin.");
  }
  return { clientId, clientSecret, secret, origin: origin.origin, allowed };
}

type Config = ReturnType<typeof privateConfig>;
type Ticket = { kind: "login"; state: string; nonce: string; verifier: string; step: boolean; privacy?: boolean; exp: number };
function sign(data: Ticket, config: Config) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return payload + "." + createHmac("sha256", config.secret).update(payload).digest("base64url");
}
export function readTicket(token: string | undefined, config: Config): Ticket | null {
  if (!token || token.length > 4096) return null;
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", config.secret).update(payload).digest();
  const actual = b64(mac);
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(b64(payload).toString()) as Ticket;
    return data.exp > now() ? data : null;
  } catch { return null; }
}
export function setHostCookie(response: NextResponse, name: string, value: string, maxAge: number) {
  response.cookies.set({ name, value, maxAge, secure: true, httpOnly: true, sameSite: "lax", path: "/" });
}
export function startLogin(config: Config, step=false, privacy=false) {
  const ticket: Ticket = { kind: "login", step, privacy, state: random(), nonce: random(), verifier: random(), exp: now()+600 };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.origin+"/auth/callback", response_type: "code",
    scope: "openid email profile", state: ticket.state, nonce: ticket.nonce, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(ticket.verifier).digest("base64url"),
  }).toString();
  if (step) url.searchParams.set("max_age","0");
  return { state:ticket.state, url, ticket: sign(ticket, config) };
}

type Claims = { iss?: string; aud?: string | string[]; azp?: string; exp?: number; iat?: number;
  nonce?: string; email?: string; email_verified?: boolean; auth_time?: number; sub?: string };
export function verifiedEmail(claims: Claims, ticket: Ticket, config: Config): string | null {
  if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss ?? "") ||
      claims.aud !== config.clientId || (claims.azp && claims.azp !== config.clientId) ||
      !Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat) || !claims.exp || claims.exp <= now() || !claims.iat || claims.iat > now()+60 || now()-claims.iat > 600 ||
      claims.nonce !== ticket.nonce || !claims.sub || claims.email_verified !== true ||
      typeof claims.email !== "string") return null;
  const email = claims.email.toLowerCase();
  return config.allowed.has(email) ? email : null;
}
type SigningJwk = webcrypto.JsonWebKey & { kid?: string; alg?: string; use?: string };
export async function finishLogin(url: URL, cookie: string | undefined, config: Config, fetcher = fetch) {
  const ticket = readTicket(cookie, config);
  const code = url.searchParams.get("code");
  if (!ticket || ticket.kind !== "login" || !code || code.length > 2048 || url.searchParams.get("state") !== ticket.state) return null;
  const options = { signal: AbortSignal.timeout(8000), redirect: "error" as const, cache: "no-store" as const };
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    ...options, method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: ticket.verifier,
      client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.origin+"/auth/callback" }),
  });
  if (!response.ok) return null;
  const { id_token: token } = await response.json() as { id_token?: string };
  if (typeof token !== "string" || token.length > 12000) return null;
  if (token.split(".").length !== 3) return null;
  const [header, claims, signature, extra] = token.split(".");
  if (!header || !claims || !signature || extra !== undefined) return null;
  const { alg, kid } = JSON.parse(b64(header).toString()) as { alg?: string; kid?: string };
  if (alg !== "RS256" || !kid) return null;
  const keys = await fetcher("https://www.googleapis.com/oauth2/v3/certs", options);
  if (!keys.ok) return null;
  const key = (await keys.json() as { keys: SigningJwk[] }).keys.find(k => k.kid === kid && k.kty === "RSA" && k.alg === "RS256" && k.use === "sig");
  if (!key || !verify("RSA-SHA256", Buffer.from(header+"."+claims), createPublicKey({ key, format: "jwk" }), b64(signature))) return null;
  const verified: Claims = JSON.parse(b64(claims).toString());
  const email = verifiedEmail(verified,ticket,config);
  if (!email || typeof verified.sub !== "string" || verified.sub.length>255) return null;
  const proof=Number.isSafeInteger(verified.auth_time) ? verified.auth_time! : 0;
  if (ticket.step && (proof<ticket.exp-605 || proof<now()-60 || proof>now()+5)) return null;
  return {email,sub:verified.sub,proof};
}
