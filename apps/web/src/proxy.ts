import { NextResponse, type NextRequest } from "next/server";
import { CHART_MARKETS } from "@/lib/markets";
import { appMode } from "@/server/mode";
import { privateConfig } from "@/server/host-auth";
import { command, sessionHandle } from "@/server/session";

// The same nonce must reach Next's renderer and the browser. Never accept a caller's nonce.
function render(request: NextRequest) {
  // After authentication, redirect old bookmarks without rendering the app shell.
  if (request.nextUrl.pathname === "/data-health") {
    const response = NextResponse.redirect(new URL("/evidence#archive", request.url));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    return response;
  }
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const development = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'none'",
    "script-src 'nonce-" + nonce + "' 'strict-dynamic'" + (development ? " 'unsafe-eval'" : ""),
    "script-src-attr 'none'",
    development ? "style-src 'self' 'unsafe-inline'" : "style-src 'self' 'nonce-" + nonce + "'",
    "style-src-attr 'unsafe-inline'", // React positioning and chart dimensions
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "manifest-src 'self'",
    "connect-src 'self' wss://stream.binance.com:9443 wss://fstream.binance.com wss://stream.bybit.com wss://data-stream.binance.vision" +
      (development ? " ws://localhost:* ws://127.0.0.1:*" : ""),
    "worker-src 'self' blob:",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "form-action 'self' https://accounts.google.com",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce",nonce);
  headers.set("content-security-policy",policy);
  // Validate before rendering can stream a 200 for a missing market.
  // Keep this inside render so private-host authentication still runs first.
  const slug = /^\/atlas\/([^/]+)\/?$/.exec(request.nextUrl.pathname)?.[1];
  const missing = slug && slug !== "specimens" && !CHART_MARKETS.some(market => market.id === slug);
  const response = missing
    ? NextResponse.rewrite(new URL("/not-found", request.url), { status: 404, request: { headers } })
    : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy",policy);
  response.headers.set("Cache-Control","private, no-store");
  return response;
}

// Navigation only. API routes and actions enforce their own policy.
export async function proxy(request: NextRequest) {
  const path=request.nextUrl.pathname;
  if (appMode()!=="private-host" || ["/signin","/health","/manifest.webmanifest","/icon.png","/opengraph-image","/app-192.png","/app-512.png","/privacy","/terms","/risk-disclaimer"].includes(path) ||
      path.startsWith("/auth/") || path.startsWith("/api/")) return render(request);
  const handle=sessionHandle(request);
  if (!handle || !await command("check",{handle})) {
    const response = NextResponse.redirect(new URL("/signin", privateConfig().origin));
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    return response;
  }
  return render(request);
}

export const config = { matcher: ["/((?!_next/static/|_next/image|alerts/sw.js).*)"] };
