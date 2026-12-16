import { createHmac, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { internalFetch, apiToken, identity } from "./token";
import { privateConfig, SESSION_COOKIE } from "./host-auth";
import { permitRequest } from "./quota";
import { bounded } from "./input";
import { appMode } from "./mode";

type Result = { profile?: Record<string,unknown>; owner?: boolean; fresh?: boolean; token?: string; maxAge?: number; receipt?: string; ok?: boolean };
export async function command(op: string, fields: Record<string, unknown> = {}): Promise<Result | null> {
  const token = apiToken();
  if (!token || appMode() !== "private-host") return null;
  const body = JSON.stringify({ ...fields, op, at: Math.floor(Date.now()/1000), request: randomBytes(24).toString("hex") });
  const proof = createHmac("sha256",privateConfig().secret).update("auth:"+body).digest("hex");
  const base = process.env.IA_INTERNAL_API_URL ?? "http://localhost:8000";
  try {
    const r = await internalFetch(fetch, new URL("/internal/session",base), { method:"POST", body, cache:"no-store",
      headers:{"content-type":"application/json","x-ia-proof":proof},
      redirect:"error",signal:AbortSignal.timeout(5000) });
    return r.ok ? await r.json() as Result : null;
  } catch { return null; }
}

export function sessionHandle(req: Request) {
  const value = (req instanceof NextRequest ? req : new NextRequest(req.url,{headers:req.headers})).cookies.get(SESSION_COOKIE)?.value;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : "";
}

export function trustedWrite(req: Request) {
  const origin=req.headers.get("origin");
  const site=req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (appMode()==="private-host") return origin===privateConfig().origin;
  const host=req.headers.get("host") ?? new URL(req.url).host;
  return origin==="http://"+host || origin==="https://"+host;
}

const deny = (status:number, detail="Access denied.") =>
  Response.json({detail},{status,headers:{"cache-control":"no-store"}});

export function protect<A extends unknown[]>(fn:(req:Request,...args:A)=>Promise<Response>) {
  return async (req:Request,...args:A):Promise<Response> => {
    if (!permitRequest(req)) return deny(429,"Too many requests.");
    const invoke=async ()=>{
      const checked=await bounded(req);
      return checked instanceof Response ? checked : fn(checked,...args);
    };
    const mode=appMode();
    const url=new URL(req.url);
    const path=url.pathname;
    const read=["GET","HEAD"].includes(req.method);
    if (mode==="demo") {
      if (!read || !(path.startsWith("/api/v1/") || path==="/api/phase12" || path==="/api/system-status")) return deny(403);
      return invoke();
    }
    if (!read && !trustedWrite(req)) return deny(403);
    if (mode==="local") {
      const host=req.headers.get("host") ?? url.host;
      if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return deny(403);
      return invoke();
    }
    const handle=sessionHandle(req);
    const user=handle && await command("check",{handle});
    if (!user) return deny(401,"Sign in again.");
    const market=read && /^\/api\/v1\/(?:time|instrument|candles|quotes|heatmap|derivatives|symbols\/search)$/.test(path);
    if (!market && !user.owner) return deny(403);
    const exporting=url.searchParams.has("export");
    const sensitive=path==="/api/v1/privacy" || exporting || req.method==="DELETE" || (!read &&
      /^\/api\/(?:ai\/(?:providers|env|chain|budgets)|v1\/learning\/quant\/(?:adaptive|automation))/.test(path));
    if ((exporting && !await command("export",{handle})) || (sensitive && !user.fresh))
      return deny(403,"Verify your identity again from the account menu first.");
    return identity.run(handle,async ()=>{
      const result=await invoke();
      result.headers.set("cache-control","private, no-store");
      return result;
    });
  };
}
