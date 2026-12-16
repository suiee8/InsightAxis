"use client";

import { useEffect, useState } from "react";

type Coverage = {
  market: string; symbol: string; timeframe: string; first: string; end: string;
  receipts: number; checksum_verified: number; flagged: number;
};
type Health = { status: "available" | "unavailable"; end_exclusive: string; start_inclusive: string; detail: string | null; series: Coverage[] };

export function ArchiveInventory() {
  const [state, setState] = useState<{ value?: Health; error?: string } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/evidence/health", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const value = await response.json() as Health;
        if (!controller.signal.aborted) setState({ value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ error: "The archive service did not respond." });
      });
    return () => controller.abort();
  }, [revision]);
  const data = state?.value;
  const error = state?.error ?? (data?.status === "unavailable" ? "Verified history is unavailable. Check service status or contact your host operator." : null);
  return (
    <section className="evidence-panel" aria-labelledby="coverage-heading">
      <h2 id="coverage-heading">Archive coverage</h2>
      {!state ? <p role="status">Loading archive receipts…</p> : null}
      {error ? <p role="status">{error} <a href="/status">Check status</a>{" "} <button className="button mini-btn" onClick={() => { setState(null); setRevision((n) => n + 1); }}>Retry</button></p> : null}
      {data?.status === "available" ? (
        <>
          <p data-testid="archive-count">{data.series.length} stored series · full replay verifies complete months from {data.start_inclusive} to {data.end_exclusive} UTC, end exclusive.</p>
          <div className="ai-table-wrap" role="region" aria-label="Verified archive coverage" tabIndex={0}>
            <table className="ai-table">
              <thead><tr><th scope="col">Pair</th><th scope="col">Market</th><th scope="col">Interval</th><th scope="col">First month</th><th scope="col">End exclusive</th><th scope="col">ZIP checksums verified</th><th scope="col">Flagged receipts</th></tr></thead>
              <tbody>
                {data.series.map((series) => (
                  <tr key={`${series.market}/${series.symbol}/${series.timeframe}`}>
                    <th scope="row">{series.symbol}</th><td>{series.market === "spot" ? "Spot" : "USD-M"}</td><td>{series.timeframe}</td><td>{series.first}</td><td>{series.end}</td><td>{series.checksum_verified} / {series.receipts}</td><td>{series.flagged}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
