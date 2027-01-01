import { PUBLIC_LIVE } from "@/lib/config";
import { publicMarket } from "./public-market";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";

const snapshotRoutes = /^\/api\/(phase12|v1\/(quotes|symbols\/search|instrument|candles|heatmap|evidence\/(health|stats(?:\/paper)?)))$/;

export async function demoSnapshot(request: Request): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  if (request.method !== "GET") return Response.json({ detail: "Demo is read-only." }, { status: 403 });
  if (pathname === "/api/v1/evidence/live-venues") return Response.json({ venues: PUBLIC_LIVE ? ["binance"] : [], demo: true });
  if (pathname === "/api/v1/alerts/events") return Response.json({ events: [], demo: true });
  if (PUBLIC_LIVE && pathname === "/api/v1/market-read") {
    const { marketRead } = await import("./market-read");
    return marketRead(searchParams);
  }
  if (!snapshotRoutes.test(pathname)) return Response.json({ detail: "Unavailable in the demo." }, { status: 503 });
  if (PUBLIC_LIVE && ["/api/v1/quotes", "/api/v1/instrument", "/api/v1/candles"].includes(pathname)) {
    return publicMarket(pathname, searchParams);
  }
  const file = process.env.IA_DEMO_SNAPSHOT_FILE;
  const expected = process.env.IA_DEMO_SNAPSHOT_SHA256;
  if (file && expected && /^[0-9a-f]{64}$/.test(expected)) {
    try {
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      let bytes: Buffer;
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > 8_000_000 || await realpath(file) !== resolve(file)) {
          throw Error("Invalid snapshot");
        }
        bytes = await handle.readFile();
      } finally {
        await handle.close();
      }
      if (createHash("sha256").update(bytes).digest("hex") === expected) {
        const snapshot = JSON.parse(bytes.toString()) as { source?: string; publishedAt?: string; routes?: Record<string, unknown> };
        searchParams.sort();
        const query = searchParams.toString();
        const key = pathname + (query ? "?" + query : "");
        if (snapshot.source === "demo" && snapshot.publishedAt && snapshot.routes && Object.hasOwn(snapshot.routes,key)) {
          return Response.json(snapshot.routes[key], { headers: {
            "cache-control": "no-store", "x-ia-source": "demo", "x-ia-published-at": new Date(snapshot.publishedAt).toISOString(),
          } });
        }
      }
    } catch { /* Fail closed on corrupt or unreadable snapshots. */ }
  }
  return Response.json({ detail: "No verified demo snapshot is available for this view." }, { status: 503 });
}
