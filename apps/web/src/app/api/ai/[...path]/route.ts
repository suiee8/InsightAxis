import { NextResponse } from "next/server";
import { internalApi } from "@/server/analysis";
import { allowedProxy, sameOrigin } from "@/server/guard";

type Ctx = { params: Promise<{ path: string[] }> };

/**
 * Settings > AI Models talks to this proxy, never to the API directly. The API keeps the keys and refuses browser
 * origins for writes, so the browser needs no cross-origin access to it. Only the listed paths pass.
 * The proxy keeps no copy of request bodies and logs nothing from them.
 */
async function forward(req: Request, ctx: Ctx): Promise<Response> {
  const { path } = await ctx.params;
  // /api/ai/<x> maps to the API's /api/v1/ai/<x>; /api/ai/verdicts maps to /api/v1/verdicts.
  const rest = path.join("/");
  const joined = rest === "verdicts" || rest.startsWith("verdicts/") ? rest : `ai/${rest}`;
  const method = req.method;
  if (!allowedProxy(joined, method)) return NextResponse.json({ detail: "Not found." }, { status: 404 });
  if (method !== "GET" && !sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  const hasBody = method !== "GET" && method !== "DELETE";
  if (hasBody && !(req.headers.get("content-type") ?? "").includes("application/json")) return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  const search = new URL(req.url).search;
  const target = `/api/v1/${joined}${search}`;
  try {
    const upstream = await fetch(`${internalApi()}${target}`, {
      method,
      headers: hasBody ? { "content-type": "application/json" } : {},
      body: hasBody ? await req.text() : undefined,
      signal: AbortSignal.timeout(120_000),
      cache: "no-store",
    });
    const text = await upstream.text();
    return new Response(upstream.status === 204 ? null : text, {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" },
    });
  } catch (e) {
    console.error("ai proxy failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ detail: "The API is not reachable." }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
