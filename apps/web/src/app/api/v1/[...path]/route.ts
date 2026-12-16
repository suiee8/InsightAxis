import { protect } from "@/server/session";
﻿import { NextResponse } from "next/server";
import { allowedV1 } from "@/server/guard";
import { demoSnapshot } from "@/server/demo";
import { appMode } from "@/server/mode";
import { forward } from "@/server/proxy";

type Ctx = { params: Promise<{ path: string[] }> };

/** Ledger, backtest and alert routes for the pages. See `allowedV1` for the exact list. */
async function handler(req: Request, ctx: Ctx): Promise<Response> {
  const path = (await ctx.params).path.join("/");
  if (appMode() === "demo") return demoSnapshot(req);
  if (!allowedV1(path, req.method)) return NextResponse.json({ detail: "Not found." }, { status: 404 });
  return forward(req, `/api/v1/${path}`);
}

export const GET = protect(handler);
export const POST = protect(handler);
export const PATCH = protect(handler);
export const DELETE = protect(handler);

export const PUT = protect(handler);
