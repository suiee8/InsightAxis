import { NextResponse, type NextRequest } from "next/server";
import { appMode } from "@/server/mode";
import { privateConfig } from "@/server/host-auth";
import { command, sessionHandle } from "@/server/session";

// Navigation only. API routes and actions enforce their own policy.
export async function proxy(request: NextRequest) {
  const path=request.nextUrl.pathname;
  if (appMode()!=="private-host" || ["/signin","/health"].includes(path) ||
      path.startsWith("/auth/") || path.startsWith("/api/")) return NextResponse.next();
  const handle=sessionHandle(request);
  if (!handle || !await command("check",{handle}))
    return NextResponse.redirect(new URL("/signin",privateConfig().origin));
  const response=NextResponse.next();
  response.headers.set("Cache-Control","private, no-store");
  return response;
}

export const config = { matcher: ["/((?!_next/static/|_next/image).*)"] };
