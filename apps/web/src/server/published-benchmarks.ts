import published from "@/app/evidence/phase10-validation.json";
import { MIN_PHASE12_SAMPLE, type Benchmark } from "@/lib/phase12";

const first = Date.UTC(2024, 4, 17);
const last = Date.UTC(2025, 2, 10);
// The public snapshot contains point estimates. The local A1 materializer supplies the daily curves.
export function publishedBenchmarks(): Benchmark[] {
  return published.validation.map((row) => {
    const values = row.trades >= MIN_PHASE12_SAMPLE ? row.mean_r?.match(/-?[0-9]+[.][0-9]+/g) : undefined;
    const bounds = values?.length === 3 ? values : null;
    const pbo = row.pbo.split(" ").at(-1);
    return {
      id: row.variant, source: "Benchmark", n: row.trades, first, last,
      days: (last - first) / 86_400_000, fingerprint: row.fingerprint,
      provenance: { data_sha256: published.result_sha256 },
      net_return: Number(row.return_pct) / 100, drawdown: Number(row.drawdown_pct) / 100,
      volatility: Number(row.volatility_pct) / 100, sharpe: Number(row.sharpe),
      sharpe_95: null, mean_r: bounds ? Number(bounds[0]) : null,
      mean_r_95: bounds ? [Number(bounds[1]), Number(bounds[2])] : null,
      dsr: Number(row.dsr_21), dsr_trials: published.validation.length,
      pbo: pbo && Number.isFinite(Number(pbo)) ? Number(pbo) : null,
      portfolio_markets: row.variant === "B0-1d" ? row.trades : null,
      equity: [],
    };
  });
}
