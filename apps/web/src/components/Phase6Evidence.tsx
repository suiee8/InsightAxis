import rows from "@/lib/phase6.json";
import { explanation } from "@/lib/phase6";

const fmt = (n: number | null) => n === null ? "—" : n.toFixed(2);
export function Phase6Evidence() {
  return <section id="phase6" className="evidence-panel" aria-labelledby="phase6-title">
    <h2 id="phase6-title">Phase 6 · No call</h2>
    <p>{explanation("gates")} BTC and ETH perpetual contracts through December 30, 2026 UTC.</p>
    <p>{explanation("costs")} {explanation("coverage")}</p>
    <div className="ai-table-wrap" role="region" aria-label="Final historical tests" tabIndex={0}>
      <table className="ai-table">
        <thead><tr>{["Market", "Hold", "Rule", "Priced calls", "Coverage", "Net bp / call", "95% interval (bp)", "Gates passed"].map(label =>
          <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={r.market + r.days + r.rule}>
          <th scope="row">{r.market}</th><td>{r.days}d</td><td>{r.rule}</td><td>{r.priced}</td>
          <td>{(r.coverage*100).toFixed(2)}%</td><td>{fmt(r.net)}</td>
          <td>{r.lo == null || r.hi == null ? "Unavailable" : fmt(r.lo) + " to " + fmt(r.hi)}</td>
          <td>{r.gates} / 5</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p>A dash means no priced calls. An interval is unavailable when a resample had no priced calls.
      The five gates cover net return, comparison with controls, consistency, adjusted significance and power.</p>
  </section>;
}
