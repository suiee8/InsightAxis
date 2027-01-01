// Serve the public feed as one same-origin module, without a chunk loader.
// Use the Rolldown version already pinned by Vite in the audited workspace lockfile.
import { rolldown } from "rolldown";

if (process.env.NEXT_PUBLIC_APP_MODE === "demo" && process.env.NEXT_PUBLIC_LIVE_MARKETS === "true") {
  const bundle = await rolldown({
    input: "src/lib/market/market.worker.ts",
    platform: "browser",
    transform: { define: {
      "process.env.NEXT_PUBLIC_APP_MODE": JSON.stringify("demo"),
      "process.env.NEXT_PUBLIC_LIVE_MARKETS": JSON.stringify("true"),
    } },
  });
  await bundle.write({ file: "public/market-feed.js", format: "es", minify: true });
  await bundle.close();
}
