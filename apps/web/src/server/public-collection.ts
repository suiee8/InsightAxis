import { appMode } from "./mode";
import { publishedBenchmarks } from "./published-benchmarks";
import replays from "./replay-results.json";

// Never substitute the public archive for a configured or private statistics store.
export function isPublicArchiveOnly() {
  return appMode() === "demo" && !process.env.IA_DEMO_SNAPSHOT_FILE && !process.env.IA_DEMO_SNAPSHOT_SHA256;
}

export function publicCollection() {
  return {
    source: "published" as const,
    through: "2026-12-30",
    replays,
    benchmarks: publishedBenchmarks(),
  };
}
