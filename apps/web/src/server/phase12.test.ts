import { describe, expect, it } from "vitest";
import type { Scope, Trade } from "@/lib/phase12";
import { scopeSummary, tradeCsv, tradePage, validScope } from "./phase12";
import { publishedBenchmarks } from "./published-benchmarks";

const row = (id: string, setup: string, symbol = "ETH/USDT") => ({ id, setup, symbol,
  regime: "sideways", timeframe: "4h", outcome: "tp", fingerprint: "31d9c93011551bf2" }) as Trade;
const scope: Scope = {
  meta: { id: "1234567812345678", source: "Replayed", n: 61, first: 1633046400000, last: 1740787200000,
    updated: 1, fingerprint: "31d9c93011551bf2", provenance: { data_sha256: "abc" } },
  stress: {},
  groups: {},
  trades: Array.from({ length: 61 }, (_, i) => row(String(i), i % 2 ? "momentum" : "reversal")),
};

describe("Phase 12 statistics contract", () => {
  it("keeps the public validation record available without a private statistics store", () => {
    const benchmarks = publishedBenchmarks();
    expect(benchmarks).toHaveLength(21);
    expect(benchmarks.find((row) => row.id === "B1-DON-4h")?.mean_r_95).toEqual([-0.143, 0.518]);
    expect(benchmarks.every((row) => row.source === "Benchmark" && row.equity.length === 0 && row.sharpe_95 === null)).toBe(true);
  });

  it("paginates and filters rows without redefining the stored statistics population", () => {
    const page = tradePage(scope, new URLSearchParams({ page: "2" }));
    expect(page.meta.source).toBe("Replayed");
    expect(page.trades).toHaveLength(11);
    const filtered = tradePage(scope, new URLSearchParams({ setup: "momentum", regime: "sideways" }));
    expect(filtered.filtered).toBe(30);
    expect(filtered.meta.n).toBe(61);
  });

  it("preserves the source, time bounds, fingerprint, and data hash in the CSV", () => {
    const csv = tradeCsv(scope, new URLSearchParams({ setup: "momentum" }));
    expect(csv).toContain("source,population_id,population_n,period_start_ms,period_end_ms,population_fingerprint");
    expect(csv).toContain('"Replayed","1234567812345678","61","1633046400000","1740787200000","31d9c93011551bf2","","abc"');
    expect(csv).not.toContain("reversal");
  });

  it("limits reads to explicit local scope IDs and keeps live paper separate", () => {
    expect(validScope("../../ledger")).toBe(false);
    expect(validScope("paper")).toBe(true);
    expect(validScope("p-1234567812345678")).toBe(true);
    const paper = { ...scope, meta: { ...scope.meta, source: "Live paper" as const }, trades: [] };
    expect(tradePage(paper, new URLSearchParams()).trades).toEqual([]);
    expect(tradePage(paper, new URLSearchParams()).meta.source).toBe("Live paper");
  });

  it("sorts before pagination, keeps missing values at the end, and leaves the receipt and stored order intact", () => {
    const values = { ...scope, trades: scope.trades.map((trade, i) => ({ ...trade, net_r: i === 60 ? null : i })) };
    const start = tradePage(values, new URLSearchParams("sort=net_r&order=desc"));
    const tail = tradePage(values, new URLSearchParams("page=2&sort=net_r&order=desc"));
    expect(start.trades).toHaveLength(50);
    expect(start.trades[0]?.net_r).toBe(59);
    expect(tail.trades[0]?.net_r).toBe(9);
    expect(tail.trades.at(-1)?.net_r).toBeNull();
    expect(values.trades[0]?.net_r).toBe(0);
    expect(start.meta).toBe(scope.meta);
    expect(scopeSummary(values)).not.toHaveProperty("trades");
    const withPath = { ...values, dated_path: [] };
    expect(scopeSummary(withPath).dated_path).toEqual([]);
    expect(tradePage(withPath, new URLSearchParams())).not.toHaveProperty("dated_path");
  });
});
