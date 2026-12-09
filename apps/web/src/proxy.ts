import { NextResponse, type NextRequest } from "next/server";
import { appMode } from "@/server/mode";
import { privateConfig, readTicket, rotateSession, SESSION_COOKIE, setHostCookie } from "@/server/host-auth";

const safeMethod = (method: string) => method === "GET" || method === "HEAD";
const publicPrivate = new Set(["/signin", "/health", "/auth/google", "/auth/callback"]);
const demoApis = ["/api/v1/", "/api/phase12", "/api/system-status"];

export function proxy(request: NextRequest) {
  const mode = appMode();
  const path = request.nextUrl.pathname;
  if (mode === "local") return NextResponse.next();
  if (mode === "demo") {
    if (!safeMethod(request.method)) return NextResponse.json({ detail: "Demo is read-only." }, { status: 403 });
    if (path.startsWith("/api/") && !demoApis.some(p => p.endsWith("/") ? path.startsWith(p) : path === p)) {
      return NextResponse.json({ detail: "This service is unavailable in the demo." }, { status: 503 });
    }
    return NextResponse.next();
  }
  const config = privateConfig();
  const origin = request.headers.get("origin");
  if (!safeMethod(request.method) && origin !== config.origin) {
    return NextResponse.json({ detail: "Cross-site request refused." }, { status: 403 });
  }
  let response: NextResponse;
  const ticket = readTicket(request.cookies.get(SESSION_COOKIE)?.value, config);
  if (publicPrivate.has(path)) response = NextResponse.next();
  else if (!ticket || ticket.kind !== "session" || !config.allowed.has(ticket.email)) {
    response = path.startsWith("/api/") || !safeMethod(request.method)
      ? NextResponse.json({ detail: "Sign in required." }, { status: 401 })
      : NextResponse.redirect(new URL("/signin", config.origin));
  } else {
    response = NextResponse.next();
    const rotated = rotateSession(ticket, config);
    if (rotated && path !== "/auth/signout") setHostCookie(response, SESSION_COOKIE, rotated.token, rotated.maxAge);
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}

export const config = { matcher: ["/((?!_next/static/|_next/image).*)"] };
