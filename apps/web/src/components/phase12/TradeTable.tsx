"use client";

import { useEffect, useState } from "react";
import { numberLabel, outcomeLabel, PHASE12_FILTERS, rLabel, timeLabel, type PageOfTrades, type Trade, type TradeSort } from "@/lib/phase12";
import { CostLabel, MarketCell, SignalCell } from "./TradeCells";
import { phase12Json } from "./usePhase12";

const labels = { symbol: "Market", timeframe: "Interval", setup: "Setup", outcome: "Outcome", regime: "Entry regime" };
type Sort = { field: TradeSort; order: "asc" | "desc" };
const columns: [TradeSort, string][] = [
  ["symbol", "Market"], ["bias", "Bias and source"], ["created_at", "Entry time"], ["outcome", "Outcome"],
  ["entry", "Entry price"], ["stop", "Stop"], ["target1", "Target"], ["r_gross", "Gross R"], ["net_r", "Net R"],
  ["cost_r", "Round-trip cost"], ["bars", "Bars held"], ["regime", "Entry regime"],
];
const price = (value: number | null) => numberLabel(value, value && value < 0.01 ? 6 : value && value < 10 ? 4 : 2);
const count = (value: number) => value.toLocaleString("en-US");

export function TradeRows({ data, onSelect }: { data: PageOfTrades; onSelect: (row: Trade) => void }) {
  return <tbody>{data.trades.map((row) => (
    <tr key={row.id} className="phase12-trade-row">
      <td><MarketCell symbol={row.symbol} interval={row.timeframe} venue={row.venue} /></td>
      <td><SignalCell bias={row.bias} confidence={row.confidence} source={data.meta.source === "Replayed" ? "Engine only" : row.model ?? row.source ?? "Unrecorded"} /></td>
      <td>{timeLabel(row.created_at)}</td>
      <td><span className="phase12-outcome" data-outcome={row.outcome ?? "open"}>{outcomeLabel(row.outcome)}</span></td>
      <td>{price(row.entry)}</td><td>{price(row.stop)}</td><td>{price(row.target1)}</td>
      <td>{rLabel(row.r_gross)}</td><td>{rLabel(row.net_r)}</td>
      <td><CostLabel cost={row.cost_r} estimated={row.exit_ts == null} /></td>
      <td>{row.bars == null ? "Unrecorded" : count(row.bars)}</td>
      <td className="phase12-regime">{row.regime ?? "Unrecorded"}</td>
      <td><button className="button mini-btn" type="button" onClick={() => onSelect(row)}>Details</button></td>
    </tr>
  ))}</tbody>;
}

export function TradeTable({ scope, firstPage }: { scope: string; firstPage: PageOfTrades }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort | null>(null);
  const [selected, setSelected] = useState<Trade | null>(null);
  const [loaded, setLoaded] = useState<{ query: string; data?: PageOfTrades; error?: string } | null>(null);
  const query = new URLSearchParams({ scope, page: String(page), ...filters,
    ...(sort ? { sort: sort.field, order: sort.order } : {}) }).toString();
  const usesFirstPage = page === 1 && !sort && PHASE12_FILTERS.every((filter) => !filters[filter]);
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
  const pages = Math.max(1, Math.ceil(data.filtered / data.pageSize));
  const shownFrom = (data.page - 1) * data.pageSize + 1;
  return (
    <div className="phase12-trades">
      <div className="phase12-filters">
        {PHASE12_FILTERS.map((key) => <label key={key}>{labels[key]}{" "}
          <select value={filters[key] ?? ""} onChange={(event) => {
            setFilters({ ...filters, [key]: event.target.value });
            setPage(1);
            setSelected(null);
          }}>
            <option value="">All</option>
            {(data.facets[key] ?? []).map((value) => <option key={value} value={value}>{key === "outcome" && value !== "Unrecorded" ? outcomeLabel(value) : value}</option>)}
          </select>
        </label>)}
        <a className="button mini-btn" href={`/api/phase12?${new URLSearchParams({ scope, ...filters, export: "csv" })}`}>Export filtered CSV</a>
      </div>
      <p className="ai-sub">{data.trades.length ? `Showing ${count(shownFrom)}–${count(shownFrom + data.trades.length - 1)} of ${count(data.filtered)} trades` : "0 matching trades"} · Page {data.page} of {pages}</p>
      {data.trades.length ? (
        <div className="ai-table-wrap phase12-table-window" key={query} tabIndex={0} role="region" aria-label="Recorded trades">
          <table className="ai-table">
            <thead><tr>{columns.map(([field, label]) => {
              const active = sort?.field === field;
              return <th scope="col" key={field} aria-sort={active ? sort.order === "asc" ? "ascending" : "descending" : undefined}>
                <button type="button" onClick={() => {
                  setSort({ field, order: active && sort.order === "asc" ? "desc" : "asc" });
                  setPage(1);
                  setSelected(null);
                }}>{label}{active && <span aria-hidden="true">{sort.order === "asc" ? " ↑" : " ↓"}</span>}</button>
              </th>;
            })}<th scope="col">Record</th></tr></thead>
            <TradeRows data={data} onSelect={setSelected} />
          </table>
        </div>
      ) : <p className="ai-empty">No recorded trades for these filters.</p>}
      <nav className="phase12-filters" aria-label="Trade pagination">
        <button type="button" className="button mini-btn" disabled={data.page === 1} onClick={() => { setPage(data.page - 1); setSelected(null); }}>Previous</button>
        <button type="button" className="button mini-btn" disabled={data.page >= pages} onClick={() => { setPage(data.page + 1); setSelected(null); }}>Next</button>
      </nav>
      {selected ? <section className="evidence-panel" aria-label="Trade record detail">
        <header><h3>{selected.symbol} record</h3><button className="button mini-btn" type="button" onClick={() => setSelected(null)}>Close details</button></header>
        <p className="ai-sub">{data.meta.source} · Run {selected.run_id ?? data.meta.id} · Engine {selected.fingerprint ?? "Unrecorded"}</p>
        <dl className="phase12-measures">
          <div><dt>Entry</dt><dd>{numberLabel(selected.entry, 6)}</dd></div>
          <div><dt>Stop</dt><dd>{numberLabel(selected.stop, 6)}</dd></div>
          <div><dt>Target</dt><dd>{numberLabel(selected.target1, 6)}</dd></div>
          <div><dt>Gross R</dt><dd>{rLabel(selected.r_gross)}</dd></div>
          <div><dt>Net R</dt><dd>{rLabel(selected.net_r)}</dd></div>
          <div><dt>Round-trip cost</dt><dd><CostLabel cost={selected.cost_r} estimated={selected.exit_ts == null} /></dd></div>
          <div><dt>Holding time</dt><dd>{selected.exit_ts == null ? "Open" : `${((selected.exit_ts - selected.created_at) / 3_600_000).toFixed(1)} hours`}</dd></div>
          <div><dt>Entry regime</dt><dd>{selected.regime ?? "Unrecorded"}</dd></div>
          <div><dt>Setup</dt><dd>{selected.setup ?? "Unrecorded"}</dd></div>
        </dl>
      </section> : null}
    </div>
  );
}
