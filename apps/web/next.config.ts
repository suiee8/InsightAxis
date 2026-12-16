import path from "node:path";
import type { NextConfig } from "next";

// Monorepo root: Turbopack must be allowed to resolve /packages/*, and standalone
// output tracing must include them.
const monorepoRoot = path.join(__dirname, "..", "..");

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const binanceWs = process.env.NEXT_PUBLIC_BINANCE_WS_URL ?? "wss://stream.binance.com:9443";
const binancePerpWs = process.env.NEXT_PUBLIC_BINANCE_PERP_WS_URL || "wss://fstream.binance.com/market";
const bybitWs = process.env.NEXT_PUBLIC_BYBIT_WS_URL ?? "wss://stream.bybit.com";
const relayWs = process.env.NEXT_PUBLIC_RELAY_WS_URL ?? apiUrl.replace(/^http/, "ws");
const isDev = process.env.NODE_ENV !== "production";
const devPort = process.env.IA_DEV_WEB_PORT ?? "3000";

// Browser network allowlist: our API plus the public exchange WebSockets the live feed uses.
const connectSrc = [
  "'self'",
  apiUrl,
  relayWs,
  binanceWs,
  new URL(binancePerpWs).origin,
  bybitWs,
  "wss://data-stream.binance.vision",
  ...(isDev ? [`ws://localhost:${devPort}`, `ws://127.0.0.1:${devPort}`] : []),
].join(" ");

const securityHeaders = [
  ...(process.env.NEXT_PUBLIC_APP_MODE === "private-host" ? [
    {key:"Strict-Transport-Security",value:"max-age=31536000"}
  ] : []),
  {
    key: "Content-Security-Policy",
    value: [
      `connect-src ${connectSrc}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "worker-src 'self' blob:",
    ].join("; "),
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  reactCompiler: true,
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  output: process.env.VERCEL ? undefined : "standalone",
  outputFileTracingIncludes: process.env.APP_MODE === "demo" ? { "/*": ["./public-demo.json"] } : {},
  outputFileTracingRoot: monorepoRoot,
  outputFileTracingExcludes: { "/*": ["../../data/**/*", "../../.env*"] },
  transpilePackages: ["@insightaxis/indicators", "@insightaxis/patterns", "@insightaxis/ew-engine", "@insightaxis/agent"],
  turbopack: {
    root: monorepoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    return [
      { source: "/atlas/specimens/:path*", destination: "/atlas", permanent: true },
      { source: "/design", destination: "/about", permanent: true },
    ];
  },
};

export default nextConfig;
