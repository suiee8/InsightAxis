"use client";

import { useEffect, useState } from "react";
import { numberLabel, pctLabel, timeLabel, type ReferenceSnapshot } from "@/lib/phase12";
import { Provenance } from "./Provenance";
import { RiskCalculator, TradeJournal } from "./ReferenceInputs";
import { phase12Json } from "./usePhase12";

export function ReferenceTools({ initial }: { initial: ReferenceSnapshot | null }) {
  const [data, setData] = useState(initial);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (!document.hidden) void phase12Json<ReferenceSnapshot | null>("?view=reference", controller.signal)
        .then((next) => { if (next && !controller.signal.aborted) setData(next); }, () => {});
    };
    if (!initial) refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [initial]);

  return <section className="wrap-wide phase12-reference" aria-labelledby="reference-tools">
    <header className="page-intro">
      <h2 id="reference-tools">Reference tools</h2>
      <p>Reference tools, not signals.</p>
    </header>
    <section className="evidence-panel" aria-labelledby="market-overview-title">
      <h3 id="market-overview-title">Market overview</h3>
      <p className="ai-sub">The imported Binance market list. Daily closed candles supply regime and volatility. Key levels are the observed 30-bar low and high, and distances are relative to the latest close. The volatility percentile compares the latest 30-bar return volatility with earlier rolling windows.</p>
      {data?.rows.length ? <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Market overview">
        <table className="ai-table phase12-reference-table">
          <thead><tr>{["Market", "Daily regime", "Volatility percentile", "Distance to range low / high", "Funding / open interest", "Daily candle freshness"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{data.rows.map((row) => <tr key={row.symbol}>
            <th scope="row">{row.symbol}<Provenance receipt={row.meta} compact /></th>
            <td className="phase12-regime">{row.regime === "unknown" ? "Unrecorded" : row.regime}</td>
            <td>{row.volatility_percentile == null ? `${row.volatility_n} of 30 comparison windows` : <>{pctLabel(row.volatility_percentile)}<small>n = {row.volatility_n} windows</small></>}</td>
            <td>{pctLabel(row.low_distance)} / {pctLabel(row.high_distance)}</td>
            <td>{row.derivative ? <>
              {row.derivative.funding == null ? "Funding unavailable" : `${numberLabel(row.derivative.funding * 100, 4)}% funding`}
              <small>{row.derivative.open_interest == null ? "Open interest unavailable" : `${numberLabel(row.derivative.open_interest)} open interest (base units)`}</small>
              {row.derivative.interest_at && <small>Open interest timestamp {timeLabel(row.derivative.interest_at)}</small>}
              <Provenance receipt={row.derivative.meta} compact />
            </> : row.symbol.includes(":") ? "Exchange snapshot unavailable" : "Spot market"}</td>
            <td>{timeLabel(row.meta.last)}<small>{row.meta.last == null ? "Unavailable" : row.stale ? "Stale at check" : "Fresh at check"}</small></td>
          </tr>)}</tbody>
        </table>
      </div> : <p role="status">Waiting for the precomputed exchange snapshot.</p>}
      {data && <p className="ai-sub">Exchange check {timeLabel(data.checked_at)}.</p>}
    </section>
    <section className="evidence-panel" aria-labelledby="baseline-title">
      <h3 id="baseline-title">Baseline readout</h3>
      <p className="ai-sub">Registered baseline, unvalidated, tested only in a net-bull window. This is an exploratory display of the registered B0 buy-and-hold rule and B1 EMA 4h rule. B1 uses closed candles and its existing bearish crossover and trailing stop. It needs a recorded bearish reset before a state can be reported.</p>
      {data?.rows.length ? <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Registered baseline states">
        <table className="ai-table phase12-reference-table">
          <thead><tr><th scope="col">Market</th><th scope="col">B0-1d</th><th scope="col">B1-EMA-4h</th></tr></thead>
          <tbody>{data.rows.map((row) => <tr key={row.symbol}><th scope="row">{row.symbol}</th>
            {row.baselines.map(({ meta, state, stale }) => <td key={meta.id}>
              <strong className="phase12-regime">{state ?? "State unrecorded"}</strong>{stale && <small>Stale candles at check</small>}
              <Provenance receipt={meta} compact />
            </td>)}
          </tr>)}</tbody>
        </table>
      </div> : <p>Waiting for precomputed baseline states.</p>}
    </section>
    <div className="phase12-split">
      <RiskCalculator model={data?.risk_model} />
      <TradeJournal />
    </div>
  </section>;
}
