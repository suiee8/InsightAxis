"use client";

import { useEffect, useState } from "react";
import { numberLabel, PHASE12_FILTERS, timeLabel, type PageOfTrades, type Trade } from "@/lib/phase12";
import { CostLabel, MarketCell, SignalCell } from "./TradeCells";
import { phase12Json } from "./usePhase12";

const labels = { symbol: "Market", timeframe: "Interval", setup: "Setup", outcome: "Outcome", regime: "Entry regime" };
const rowHeight = 86;

export function TradeTable({ scope, firstPage }: { scope: string; firstPage: PageOfTrades }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Trade | null>(null);
  const [loaded, setLoaded] = useState<{ query: string; data?: PageOfTrades; error?: string } | null>(null);
  const query = new URLSearchParams({ scope, page: String(page), ...filters }).toString();
  const usesFirstPage = page === 1 && PHASE12_FILTERS.every((filter) => !filters[filter]);
  useEffect(() => {
    if (usesFirstPage) return;
    const controller = new AbortController();
    phase12Json<PageOfTrades>(`?${query}`, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setLoaded({ query, data }); },
      (error: unknown) => { if (!controller.signal.aborted) setLoaded({ query, error: error instanceof Error ? error.message : "Trades unavailable." }); },
    );
    return () => controller.abort();
  }, [query, usesFirstPage]);

  const current = usesFirstPage ? { data: firstPage } : loaded?.query === query ? loaded : null;
  const data = current?.data;
  if (!current) return <p role="status">Loading recorded trades…</p>;
  if (!data) return <p role="alert">{"error" in current ? current.error : "Trades unavailable."}</p>;
  const start = Math.max(0, Math.floor(offset / rowHeight) - 2);
  const end = Math.min(data.trades.length, start + 11);
  const pages = Math.max(1, Math.ceil(data.filtered / data.pageSize));
  return (
    <div className="phase12-trades">
      <div className="phase12-filters">
        {PHASE12_FILTERS.map((key) => <label key={key}>{labels[key]}{" "}
          <select value={filters[key] ?? ""} onChange={(event) => {
            setFilters({ ...filters, [key]: event.target.value });
            setPage(1);
            setOffset(0);
            setSelected(null);
          }}>
            <option value="">All</option>
            {(data.facets[key] ?? []).map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>)}
        <a className="button mini-btn" href={`/api/phase12?${new URLSearchParams({ scope, ...filters, export: "csv" })}`}>Export filtered CSV</a>
      </div>
      <p className="ai-sub">{data.filtered.toLocaleString()} matching recorded trades · Page {data.page} of {pages}</p>
      {data.trades.length ? (
        <div className="ai-table-wrap phase12-table-window" key={query} tabIndex={0} role="region" aria-label="Recorded trades"
          onScroll={(event) => setOffset(event.currentTarget.scrollTop)}>
          <table className="ai-table">
            <thead><tr>{["Market", "Bias and source", "Entry time", "Outcome", "Net R", "Round-trip cost", "Record"].map((name) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
            <tbody>
              {start > 0 && <tr aria-hidden="true"><td colSpan={7} style={{ height: start * rowHeight }} className="phase12-spacer" /></tr>}
              {data.trades.slice(start, end).map((row) => (
                <tr key={row.id} className="phase12-trade-row">
                  <td><MarketCell symbol={row.symbol} interval={row.timeframe} venue={row.venue} /></td>
                  <td><SignalCell bias={row.bias} confidence={row.confidence} source={data.meta.source === "Replayed" ? "Engine only" : row.model ?? row.source ?? "Unrecorded"} /></td>
                  <td>{timeLabel(row.created_at)}</td><td>{row.outcome ?? "Open"}</td><td>{numberLabel(row.net_r)}</td>
                  <td><CostLabel cost={row.cost_r} estimated={row.exit_ts == null} /></td>
                  <td><button className="button mini-btn" type="button" onClick={() => setSelected(row)}>Details</button></td>
                </tr>
              ))}
              {end < data.trades.length && <tr aria-hidden="true"><td colSpan={7} style={{ height: (data.trades.length - end) * rowHeight }} className="phase12-spacer" /></tr>}
            </tbody>
          </table>
        </div>
      ) : <p className="ai-empty">No recorded trades for these filters.</p>}
      <div className="phase12-filters" aria-label="Trade pagination">
        <button type="button" className="button mini-btn" disabled={data.page === 1} onClick={() => { setPage(data.page - 1); setOffset(0); setSelected(null); }}>Previous</button>
        <button type="button" className="button mini-btn" disabled={data.page >= pages} onClick={() => { setPage(data.page + 1); setOffset(0); setSelected(null); }}>Next</button>
      </div>
      {selected ? <section className="evidence-panel" aria-label="Trade record detail">
        <header><h3>{selected.symbol} record</h3><button className="button mini-btn" type="button" onClick={() => setSelected(null)}>Close details</button></header>
        <p className="ai-sub">{data.meta.source} · Run {selected.run_id ?? data.meta.id} · Engine {selected.fingerprint ?? "Unrecorded"}</p>
        <dl className="phase12-measures">
          <div><dt>Entry</dt><dd>{numberLabel(selected.entry, 6)}</dd></div>
          <div><dt>Stop</dt><dd>{numberLabel(selected.stop, 6)}</dd></div>
          <div><dt>Target</dt><dd>{numberLabel(selected.target1, 6)}</dd></div>
          <div><dt>Net R</dt><dd>{numberLabel(selected.net_r)}</dd></div>
          <div><dt>Round-trip cost</dt><dd><CostLabel cost={selected.cost_r} estimated={selected.exit_ts == null} /></dd></div>
          <div><dt>Holding time</dt><dd>{selected.exit_ts == null ? "Open" : `${((selected.exit_ts - selected.created_at) / 3_600_000).toFixed(1)} hours`}</dd></div>
          <div><dt>Entry regime</dt><dd>{selected.regime ?? "Unrecorded"}</dd></div>
          <div><dt>Setup</dt><dd>{selected.setup ?? "Unrecorded"}</dd></div>
        </dl>
      </section> : null}
    </div>
  );
}
