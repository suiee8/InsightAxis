import { NextResponse } from "next/server";
import { internalApi } from "./analysis";
import { sameOrigin } from "./guard";
import { authHeaders } from "./token";

/**
 * Forwards one browser request to the API after the caller has checked the path against an allow-list.
 * Bodies are passed through untouched and never logged. Writes need a same-origin browser (or no Origin at all).
 */
export async function forward(req: Request, apiPath: string): Promise<Response> {
  const method = req.method;
  if (method !== "GET" && !sameOrigin(req)) return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  const hasBody = method !== "GET" && method !== "DELETE";
  if (hasBody && !(req.headers.get("content-type") ?? "").includes("application/json")) {
    return NextResponse.json({ detail: "Send JSON." }, { status: 415 });
  }
  try {
    const upstream = await fetch(`${internalApi()}${apiPath}${new URL(req.url).search}`, {
      method,
      headers: { ...(hasBody ? { "content-type": "application/json" } : {}), ...authHeaders() },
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
    console.error("proxy failed", e instanceof Error ? e.name : "error");
    return NextResponse.json({ detail: "The API is not reachable." }, { status: 502 });
  }
}
