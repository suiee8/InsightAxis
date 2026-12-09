import { intervalLabel, numberLabel, pctLabel, rLabel, type Benchmark } from "@/lib/phase12";
import { Provenance } from "../phase12/Provenance";

const columns = ["Variant", "Net return", "Mean net R (95% interval)", "Drawdown", "Annualized volatility", "Sharpe (95% interval)", "DSR", "Family PBO"];

export function PublishedBenchmarks({ records }: { records: Benchmark[] }) {
  return (
    <>
      <details id="published-benchmark-results">
        <summary>Archived results for all {records.length} configurations</summary>
        <div className="ai-table-wrap benchmark-table" role="region" aria-label="All published benchmark results" tabIndex={0}>
          <table className="ai-table">
            <thead>
              <tr>{columns.map((label) => <th key={label} scope="col">{label}</th>)}</tr>
            </thead>
            <tbody>
              {records.map((row) => (
                <tr key={row.fingerprint}>
                  <th scope="row">{row.id}<Provenance receipt={row} compact /></th><td>{pctLabel(row.net_return)}<small className="phase12-cell-line">10 bp fee + 2 bp slippage per side</small></td>
                  <td>{row.portfolio_markets ? `Portfolio of ${row.portfolio_markets} markets; no per-trade interval`
                    : row.mean_r != null ? `${rLabel(row.mean_r)} (${intervalLabel(row.mean_r_95)})` : `${row.n ?? "Unrecorded"} of 30 resolved`}</td>
                  <td>{pctLabel(Math.abs(row.drawdown))}</td><td>{pctLabel(row.volatility)}</td>
                  <td>{numberLabel(row.sharpe)} ({row.sharpe_95 ? intervalLabel(row.sharpe_95) : "interval not recorded"})</td>
                  <td>{numberLabel(row.dsr, 3)}{row.dsr_trials != null && <small className="phase12-cell-line">n = {row.dsr_trials} trials</small>}</td>
                  <td>{numberLabel(row.pbo, 3)}{row.pbo_splits != null && <small className="phase12-cell-line">n = {row.pbo_splits} splits</small>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ai-sub">Published results SHA-256 <code>{records[0]?.provenance?.data_sha256}</code></p>
      </details>
      <details>
        <summary>Limits of the archived comparison</summary>
        <ul>
          <li>The original raw ZIP collection and original strategy-run access log are incomplete. The recorded A1 rerun is the source for this table.</li>
          <li>Phase 11 stores whole-window B0 and B1 comparisons. Their saved summaries lack the detailed records needed for matching regime and early-window splits.</li>
          <li>B2 and B3 appear in Phase 10. Matching Phase 11 results for those references are unavailable.</li>
          <li>Pre-holdout matched comparisons provided no evidence of risk-adjusted outperformance over both B0 and B1 at any tested cost setting. Application replay omitted perpetual funding.</li>
        </ul>
        <p className="ai-sub">See <a href="/methodology">Methodology</a> for study provenance and publication criteria.</p>
      </details>
    </>
  );
}
