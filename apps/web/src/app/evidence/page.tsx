import { ReplayPool } from "@/components/evidence/ReplayPool";
import published from "./phase10-validation.json";
import type { Metadata } from "next";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

export const metadata: Metadata = { title: "Evidence" };

const phase10 = "https://example.invalid/original-repository/blob/b430d76/docs";

export default function EvidencePage() {
  return (
    <main className="wrap">
      <section className="page-intro">
        <h1 className="page-title">Trading evidence</h1>
        <p>All 21 registered configurations remain Unvalidated. The final holdout is sealed.</p>
      </section>
      <EvidenceStatsPanel title="Replayed and forward evidence" browseArchive comparison />
      <ReplayPool />
      <section className="evidence-panel">
        <h2>Trust gate</h2>
        <p>The sealed final holdout has no approved evidence record. The validation criteria are awaiting holdout results.</p>
        <ul>
          <li>At least 300 trades across 3 assets and 2 regimes.</li>
          <li>Positive mean R after costs with a nonnegative bootstrap 95% lower bound.</li>
          <li>Deflated Sharpe probability of at least 0.95 at the registered trial count.</li>
          <li>Positive mean R at 2× costs and positive performance on at least two thirds of assets.</li>
          <li>Forward validation also requires 100 comparable, resolved live paper trades with mean R inside the holdout interval.</li>
        </ul>
      </section>
      <section className="evidence-panel">
        <h2>Registered benchmarks and strategies</h2>
        <p>The approved Phase 10 A1 comparison found no strategy with demonstrated after-cost outperformance over both B0 and B1. There is no nomination.</p>
        <p>Phase 11 reports performance over the verified pre-holdout archive and includes matched-window diagnostic benchmarks above. The registered benchmarks use their original train and validation windows and portfolio-return metrics.</p>
        <p>21 unique fingerprints and 42 recorded attempts. Combined train and validation covered a net-bull market without a sustained bear period. Validation lasted 297 days. B0 and B2 are subject to survivor selection. H5 made no decision changes, and H1 on 1d made almost none.</p>
        <p>Original operator identity, complete raw ZIP collection and original access log remain unrecovered.</p>
        <details open>
          <summary>Phase 10 A1 validation · B0–B3 and H1–H6</summary>
          <p className="ai-sub">Run <code>{published.run_id}</code> · 17 May 2024 to 9 March 2025 UTC. The archived output reports point Sharpe; its confidence interval and exposure were unrecorded. Mean R shows its published 95% interval where the sample permits.</p>
          <div className="ai-table-wrap" role="region" aria-label="Published Phase 10 A1 validation results" tabIndex={0}>
            <table className="ai-table">
              <thead>
                <tr>{["Variant", "Trades", "Net return %", "Mean R", "Drawdown %", "Annualized volatility %", "Sharpe", "DSR N=21", "DSR N=42", "PBO family"].map((label) => <th key={label} scope="col">{label}</th>)}</tr>
              </thead>
              <tbody>
                {published.validation.map((row) => (
                  <tr key={row.fingerprint}>
                    <th scope="row" title={row.fingerprint}>{row.variant}</th><td>{row.trades}</td><td>{row.return_pct}</td>
                    <td>{row.mean_r ?? `${row.trades} of 30 collected`}</td>
                    <td>{row.drawdown_pct}</td><td>{row.volatility_pct}</td><td>{row.sharpe}</td><td>{row.dsr_21}</td><td>{row.dsr_42}</td><td>{row.pbo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ai-sub">Published results SHA-256 <code>{published.result_sha256}</code></p>
        </details>
        <ul>
          <li><a href={phase10 + "/phases/phase-10-recovery.md#phase-10-a1-rerun"}>A1 results for all 21 configurations and benchmarks B0–B3</a></li>
          <li><a href={phase10 + "/EVIDENCE-PROTOCOL.md"}>Registered protocol and trust criteria</a></li>
        </ul>
      </section>
    </main>
  );
}
