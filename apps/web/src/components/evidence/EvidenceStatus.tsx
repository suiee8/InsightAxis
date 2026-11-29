export function EvidenceStatus() {
  return (
    <section id="validation" className="evidence-panel" aria-labelledby="validation-title">
      <header>
        <h2 id="validation-title">Validation status</h2>
        <span className="badge" data-state="offline">Unvalidated</span>
      </header>
      <p>All 21 registered configurations remain unvalidated. The Phase 10 A1 rerun reproduced the published train and validation results. No configuration earned a nomination for the final holdout, which remains sealed.</p>
      <dl className="evidence-sources">
        <div><dt>Registered Phase 10 study</dt><dd>Published development results for the fixed protocol. No demonstrated after-cost outperformance over both benchmark families.</dd></div>
        <div><dt>Application replay</dt><dd>Historical diagnostics for a specific market and interval. Availability depends on the imported archive and saved replay jobs.</dd></div>
        <div><dt>Forward paper</dt><dd>Prospective observations from paper tracking. Progress depends on comparable resolved plans and an approved reference.</dd></div>
        <div><dt>Final holdout</dt><dd>Sealed. Approval of a nominated configuration and a recorded holdout result are required for the replay validation gate.</dd></div>
      </dl>
      <details>
        <summary>Registered validation requirements</summary>
        <ul>
          <li>At least 300 holdout trades across 3 assets and 2 market regimes.</li>
          <li>Positive mean R after costs with a nonnegative bootstrap 95% lower bound.</li>
          <li>Deflated Sharpe probability of at least 0.95 at the registered trial count.</li>
          <li>Positive mean R at twice the registered costs and in at least two thirds of evaluated assets.</li>
          <li>Forward validation also requires 100 comparable resolved paper trades with mean R inside the approved holdout interval.</li>
        </ul>
      </details>
    </section>
  );
}
