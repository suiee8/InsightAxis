import { describe, expect, it } from "vitest";
import type { Scope, Trade } from "@/lib/phase12";
import { tradeCsv, tradePage, validScope } from "./phase12";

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
});
