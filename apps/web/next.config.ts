import path from "node:path";
import type { NextConfig } from "next";

// Monorepo root: Turbopack must be allowed to resolve /packages/*, and standalone
// output tracing must include them.
const monorepoRoot = path.join(__dirname, "..", "..");

const nextConfig: NextConfig = {
  reactCompiler: true,
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  output: "standalone",
  outputFileTracingRoot: monorepoRoot,
  transpilePackages: ["@insightaxis/indicators"],
  turbopack: {
    root: monorepoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
