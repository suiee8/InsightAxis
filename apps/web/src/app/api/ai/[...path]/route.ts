import { NextResponse } from "next/server";
import { allowedProxy } from "@/server/guard";
import { forward } from "@/server/proxy";

type Ctx = { params: Promise<{ path: string[] }> };

/**
 * Settings > AI Models talks to this proxy, never to the API directly. The API keeps the keys and refuses browser
 * origins for writes, so the browser needs no cross-origin access to it. Only the listed paths pass, and
 * completions are not among them. /api/ai/<x> maps to /api/v1/ai/<x>; /api/ai/verdicts maps to /api/v1/verdicts.
 */
async function handler(req: Request, ctx: Ctx): Promise<Response> {
  const rest = (await ctx.params).path.join("/");
  const joined = rest === "verdicts" || rest.startsWith("verdicts/") ? rest : `ai/${rest}`;
  if (!allowedProxy(joined, req.method)) return NextResponse.json({ detail: "Not found." }, { status: 404 });
  return forward(req, `/api/v1/${joined}`);
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
