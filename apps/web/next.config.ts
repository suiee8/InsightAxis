import path from "node:path";
import type { NextConfig } from "next";

// Monorepo root: Turbopack must be allowed to resolve /packages/*, and standalone
// output tracing must include them.
const monorepoRoot = path.join(__dirname, "..", "..");

const securityHeaders = [
  ...(process.env.NEXT_PUBLIC_APP_MODE === "private-host" ? [
    {key:"Strict-Transport-Security",value:"max-age=31536000"}
  ] : []),
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy-Report-Only", value: "require-trusted-types-for 'script'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  reactCompiler: true,
  experimental: { turbopackScopeHoisting: false, turbopackChunking: { maxChunkSize: 175000 } },
  poweredByHeader: false,
  output: process.env.VERCEL ? undefined : "standalone",
  outputFileTracingIncludes: process.env.APP_MODE === "demo" && process.env.NEXT_PUBLIC_LIVE_MARKETS !== "true" ? { "/*": ["./public-demo.json"] } : {},
  outputFileTracingRoot: monorepoRoot,
  outputFileTracingExcludes: { "/*": ["../../data/**/*", "../../.env*"] },
  transpilePackages: ["@insightaxis/indicators", "@insightaxis/patterns", "@insightaxis/ew-engine", "@insightaxis/agent"],
  turbopack: {
    root: monorepoRoot,
    // Split the renderer at source module boundaries instead of bundling its monolithic distribution.
    resolveAlias: { three: "three/src/Three.js" },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      ...["/_next/static/:path*", "/_next/image", "/design", "/atlas/specimens/:path*"].map(source => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" }],
      })),
      // Workers load same-origin chunks and market data. Meshopt decodes the bull model with WebAssembly.
      ...["/_next/static/chunks", "/_next/static/immutable/chunks"].map(directory => ({
        source: directory + "/turbopack-worker-:hash.js",
        headers: [
        { key: "Content-Security-Policy", value: [
          "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "base-uri 'none'", "frame-ancestors 'none'",
          process.env.APP_MODE === "demo" && process.env.NEXT_PUBLIC_LIVE_MARKETS !== "true" ? "connect-src 'self'" :
            "connect-src 'self' wss://stream.binance.com:9443 wss://fstream.binance.com wss://stream.bybit.com wss://data-stream.binance.vision",
        ].join("; ") },
        ],
      })),
      { source: "/alerts/sw.js", headers: [
        { key: "Service-Worker-Allowed", value: "/alerts/" },
        { key: "Cache-Control", value: "no-store" },
        { key: "Content-Security-Policy", value: "default-src 'none'; img-src 'self'" },
      ] },
    ];
  },
  async redirects() {
    return [
      { source: "/trading/grid", destination: "/trading", permanent: true },
      { source: "/atlas/specimens/:path*", destination: "/atlas", permanent: true },
      { source: "/design", destination: "/about", permanent: true },
    ];
  },
};

export default nextConfig;
