"use client";

import { authorizeExport } from "@/lib/authorize-export";
import { edgeStatus, type EdgeStatus } from "@/components/EdgeStatus";
import { CostLabel, MarketCell, SignalCell, planCostR } from "@/components/phase12/TradeCells";
import { activeMarket, tradingPath } from "@/lib/markets";
import Link from "next/link";
import { RecordAnnotation, type Annotation } from "./RecordAnnotation";
import { PaperForward } from "./PaperForward";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "../icons";

interface Row {
  verdict_id: string;
  setup: string | null;
  annotation: Annotation | null;
  packet_hash: string;
  engine_fingerprint: string | null;
  edge_status?: EdgeStatus;
  paper_note?: string | null;
  created_at: number;
  symbol: string;
  venue: string;
  timeframe: string;
  bias: string;
  confidence: string;
  source: string;
  provider_label: string | null;
  model: string | null;
  side: string | null;
  entry: number | null;
  stop: number | null;
  target1: number | null;
  exit_price?: number | null;
  status: "open" | "resolved" | "no_plan";
  outcome: "tp" | "sl" | "invalidated" | "expired" | null;
  r: number | null;
  ambiguous: boolean;
  bars_seen: number;
  horizon_bars: number;
  observed_bar_at?: number | null;
  observed_close?: number | null;
  mfe_r?: number | null;
  mae_r?: number | null;
  review_reason?: string | null;
  review_net_r?: number | null;
}

interface Bucket {
  n: number;
  status: string;
  needed?: number;
  win_rate?: number;
  win_rate_ci?: [number, number];
  mean_r?: number;
  mean_r_lcb?: number;
}

interface Calibration {
  curve: (Bucket & { band: string })[];
  min_samples: number;
  resolved: number;
  open: number;
  buckets: Record<"low" | "medium" | "high", Bucket>;
  strong_gate: { open: boolean; reason: string; min_proven: number };
}

interface Compare {
  provider: string;
  model: string;
  verdicts: number;
  with_plan: number;
  calls: number;
  call_failures: number;
  validation_failures: number;
  retried: number;
  mean_ms: number | null;
  outcomes: Bucket;
}

const OUTCOME: Record<string, string> = {
  tp: "Target hit",
  sl: "Stop hit",
  invalidated: "Invalidated",
  expired: "Expired",
  stop_gap: "Opened through the stop",
  stop_target_same_candle: "Stop and target touched in the same candle",
};

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
const price = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 });

function BucketCell({ b }: { b: Bucket }) {
  if (b.status !== "ok") return <span className="bucket-muted">insufficient data ({b.n} of {b.needed ?? 30} resolved)</span>;
  if (typeof b.win_rate !== "number" || typeof b.mean_r !== "number") return <span>Metrics unrecorded (n={b.n})</span>;
  return (
    <span className="bucket-highlight">
      <strong>{pct(b.win_rate)}</strong> won{b.win_rate_ci ? ` (95% range ${pct(b.win_rate_ci[0])} to ${pct(b.win_rate_ci[1])})` : ""}
      {", "}mean <strong>{b.mean_r.toFixed(2)}R</strong> (n={b.n})
    </span>
  );
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/v1/ledger${path}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

const filters = [["symbol", "Asset"], ["timeframe", "Timeframe"], ["setup", "Setup"], ["outcome", "Outcome"], ["source", "Source"]] as const;

async function exportRows(rows: Row[]) {
  if (!await authorizeExport()) return;
  const keys = ["verdict_id", "created_at", "venue", "symbol", "timeframe", "setup", "source", "provider_label", "model", "status", "outcome", "r", "packet_hash", "engine_fingerprint"] as const;
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    const safe = typeof value === "string" && /^[\s=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const lines = [
    [...keys, "edge_status", "tags", "notes"].join(","),
    ...rows.map((row) => [...keys.map((key) => row[key]), edgeStatus(row.edge_status), row.annotation?.tags.join(", "), row.annotation?.notes].map(cell).join(",")),
  ];
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const download = document.createElement("a");
  download.href = url;
  download.download = "insightaxis-collection.csv";
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function LedgerView({ onCalibration }: { onCalibration: (calibration: Calibration | null) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cal, setCal] = useState<Calibration | null>(null);
  const [cmp, setCmp] = useState<Compare[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calibrationError, setCalibrationError] = useState(false);
  const [comparisonError, setComparisonError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [by, setBy] = useState("setup");
  const [breakdown, setBreakdown] = useState<{ by: string; groups?: Record<string, Bucket> } | null>(null);
  const groups = breakdown?.by === by ? breakdown.groups : undefined;

  // Filters for verdicts table
  const [scopes, setScopes] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "resolved" | "with_plan">("all");

  useEffect(() => {
    if (!rows) return;
    const controller = new AbortController();
    get<{ groups: Record<string, Bucket> }>(`/breakdown?by=${by}`, controller.signal)
      .then(({ groups }) => {
        if (!controller.signal.aborted) setBreakdown({ by, groups });
      })
      .catch(() => {
        if (!controller.signal.aborted) setBreakdown({ by });
      });
    return () => controller.abort();
  }, [by, rows]);

  const loadLedger = useCallback((signal?: AbortSignal) => Promise.all([
    get<{ rows: Row[] }>("?limit=500", signal).then(({ rows }) => {
      if (signal?.aborted) return;
      setRows(rows);
      setError(null);
    }).catch((error: unknown) => {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : "Could not load the ledger.");
    }),
    get<Calibration>("/calibration", signal).then((value) => {
      if (signal?.aborted) return;
      setCal(value);
      setCalibrationError(false);
      onCalibration(value);
    }).catch(() => {
      if (signal?.aborted) return;
      setCal(null);
      setCalibrationError(true);
      onCalibration(null);
    }),
    get<{ rows: Compare[] }>("/comparison", signal).then(({ rows }) => {
      if (signal?.aborted) return;
      setCmp(rows);
      setComparisonError(false);
    }).catch(() => {
      if (signal?.aborted) return;
      setCmp(null);
      setComparisonError(true);
    }),
  ]), [onCalibration]);

  useEffect(() => {
    const controller = new AbortController();
    void loadLedger(controller.signal);
    return () => controller.abort();
  }, [loadLedger]);

  const check = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/ledger/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { checked: number; resolved: number; errors: number };
      await loadLedger();
      setNote(`Checked ${j.checked} open verdict${j.checked === 1 ? "" : "s"}: ${j.resolved} resolved, ${j.errors} could not be checked.`);
    } catch (e) {
      setNote(e instanceof Error ? `Could not complete the ledger refresh (${e.message}).` : "Could not complete the ledger refresh.");
    } finally {
      setBusy(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!rows) return [];
    return rows.filter((r) => {
      const matchSearch =
        search === "" ||
        r.symbol.toLowerCase().includes(search.toLowerCase()) ||
        r.venue.toLowerCase().includes(search.toLowerCase()) ||
        r.timeframe.toLowerCase().includes(search.toLowerCase());

      const matchStatus =
        statusFilter === "all"
          ? true
          : statusFilter === "open"
          ? r.status === "open"
          : statusFilter === "resolved"
          ? r.status === "resolved"
          : Boolean(r.side);

      return matchSearch && matchStatus && filters.every(([key]) => !scopes[key] || (r[key] ?? "__none") === scopes[key]);
    });
  }, [rows, scopes, search, statusFilter]);

  if (!rows) {
    return error
      ? <p className="vd-error" role="alert">Could not load the ledger ({error}). <button type="button" className="button mini-btn" onClick={() => void loadLedger()}>Retry</button></p>
      : <p className="ai-sub loading-block" role="status">Loading ledger records…</p>;
  }

  return (
    <div className="ledger-container">
      {error ? <p className="vd-error" role="status">Refresh failed ({error}). Showing the last loaded records.</p> : null}

      {note ? (
        <div className="ai-warn" role="status">
          <Icon name="pulse" /> {note}
        </div>
      ) : null}

      {/* Main Tracked Verdicts Section */}
      <section className="ai-block" aria-labelledby="rows-title">
        <div className="section-heading">
          <div>
            <h2 id="rows-title">Recorded outcomes</h2>
            <p className="ai-sub">{filteredRows.length} of {rows.length} loaded records shown{rows.length === 500 ? " · latest 500 records" : ""}.</p>
          </div>
          <button type="button" className="button mini-btn" onClick={() => void check()} disabled={busy}>
            {busy ? "Checking…" : "Check open plans"}
          </button>
        </div>

        {/* Ledger Filter Toolbar */}
        <div className="collection-control-bar">
          <div className="collection-search-wrap">
            <input
              type="search"
            placeholder="Market, interval or venue"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="collection-search-input"
              aria-label="Search ledger records"
            />
          </div>

          {filters.map(([key, label]) => (
            <label key={key}>{label}{" "}
              <select value={scopes[key] ?? ""} onChange={(event) => setScopes({ ...scopes, [key]: event.target.value })}>
                <option value="">All</option>
                {Array.from(new Set(rows.map((row) => row[key] ?? "__none"))).sort().map((value) => (
                  <option key={value} value={value}>{value === "__none" ? "None recorded" : OUTCOME[value] ?? value}</option>
                ))}
              </select>
            </label>
          ))}
          <button className="button mini-btn" disabled={!filteredRows.length} onClick={() => exportRows(filteredRows)}>Export visible CSV</button>

          <div className="filter-list" role="group" aria-label="Status filter">
            {[
              { id: "all", label: "All Records" },
              { id: "open", label: "Open Plans" },
              { id: "resolved", label: "Resolved" },
              { id: "with_plan", label: "With Trade Plan" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={statusFilter === f.id}
                onClick={() => setStatusFilter(f.id as typeof statusFilter)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <p className="ai-empty">{rows.length ? "No records match these filters." : "No verdicts are in the ledger yet. Saved analyses appear here as they are recorded."}</p>
        ) : (
          <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Verdict ledger table">
            <table className="ai-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Market</th>
                  <th scope="col">Bias & Confidence</th>
                  <th scope="col">Edge Status</th>
                  <th scope="col">Planned Trade</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Recorded R</th>
                  <th scope="col">Saved details</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r) => {
                  const isPositive = (r.r ?? 0) > 0;
                  const isNegative = (r.r ?? 0) < 0;
                  const market = activeMarket(r.venue, r.symbol);
                  const markR = r.status === "open" && r.observed_close != null && r.entry != null && r.stop != null && r.entry !== r.stop
                    ? (r.observed_close - r.entry) * (r.side === "short" ? -1 : 1) / Math.abs(r.entry - r.stop) : null;

                  return (
                    <tr key={r.verdict_id}>
                      <td>{when(r.created_at)}</td>
                      <th scope="row"><MarketCell symbol={r.symbol} interval={r.timeframe} venue={r.venue} /></th>
                      <td><SignalCell bias={r.bias} confidence={r.confidence}
                        source={r.source === "model" ? [r.provider_label, r.model].filter(Boolean).join(" · ") || "Model details unrecorded" : "Engine only"} /></td>
                      <td>{edgeStatus(r.edge_status) === "Unvalidated" ? null : edgeStatus(r.edge_status)}</td>
                      <td>
                        {r.side ? (
                          <div className="plan-inline-pill">
                            <strong>{r.side.toUpperCase()}</strong> @ {r.entry === null ? "Unrecorded" : price.format(r.entry)}
                            {" · "}Stop {r.stop === null ? "unrecorded" : price.format(r.stop)}
                            {" · "}Target {r.target1 === null ? "unrecorded" : price.format(r.target1)}
                            <small className="phase12-cell-line">
                              <CostLabel cost={planCostR(r.entry, r.stop, r.exit_price ?? r.target1)} estimated={r.exit_price == null} />
                            </small>
                          </div>
                        ) : (
                          <span className="bucket-muted">No valid plan</span>
                        )}
                      </td>
                      <td>
                        {r.status === "open" ? (
                          <span className="outcome-pill open">
                            Open ({r.bars_seen}/{r.horizon_bars} bars)
                          </span>
                        ) : r.status === "no_plan" ? (
                          <span className="outcome-pill neutral">Not scored</span>
                        ) : (
                          <span className={`outcome-pill ${r.outcome === "tp" ? "win" : r.outcome === "sl" ? "loss" : "neutral"}`}>
                            {OUTCOME[r.outcome ?? ""] ?? "Outcome unrecorded"}
                            {r.ambiguous ? " (ambiguous)" : ""}
                          </span>
                        )}
                        {r.paper_note ? <small className="ai-sub">{r.paper_note}</small> : null}
                        {r.observed_close != null && r.observed_bar_at != null && (
                          <details>
                            <summary>Forward review</summary>
                            <small className="phase12-cell-line">Reviewed candle close {price.format(r.observed_close)} · candle opened {when(r.observed_bar_at)}</small>
                            {markR != null && <small className="phase12-cell-line">Close versus planned entry {markR.toFixed(2)}R</small>}
                            {r.mfe_r != null && r.mae_r != null && <small className="phase12-cell-line">
                              Favorable {r.mfe_r.toFixed(2)}R · adverse {r.mae_r.toFixed(2)}R
                            </small>}
                            {r.review_reason && <small className="phase12-cell-line">{OUTCOME[r.review_reason]}</small>}
                            {r.review_net_r != null && <small className="phase12-cell-line">{r.review_net_r.toFixed(2)}R after estimated fees and slippage</small>}
                            {market && <Link className="phase12-cell-line" href={tradingPath(market)} prefetch={false}>Open {market.name} chart</Link>}
                          </details>
                        )}
                      </td>
                      <td>
                        {r.status === "resolved" && typeof r.r === "number" ? (
                          <span className={`r-pill ${isPositive ? "pos" : isNegative ? "neg" : "neutral"}`}>
                            {r.r >= 0 ? "+" : ""}{r.r.toFixed(2)}R
                          </span>
                        ) : (
                          r.status === "resolved" ? "Unrecorded" : "—"
                        )}
                      </td>
                      <td>
                        {"annotation" in r ? <RecordAnnotation id={r.verdict_id} initial={r.annotation} saved={(annotation) =>
                          setRows((existing) => existing?.map((row) => row.verdict_id === r.verdict_id ? { ...row, annotation } : row) ?? null)} /> : null}
                        <details><summary>Provenance</summary>
                          <small className="ai-meta">{r.venue} · {r.setup ?? "No setup"} · {r.source}</small>
                          <small className="ai-meta">Verdict {r.verdict_id}</small>
                          <small className="ai-meta">Packet {r.packet_hash || "Unrecorded"}</small>
                          <small className="ai-meta">Engine {r.engine_fingerprint ?? "Unrecorded"}</small>
                          <a className="phase12-cell-line" href={`/api/v1/verdicts/${encodeURIComponent(r.verdict_id)}?export=json`} download>Download analysis record</a>
                        </details>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PaperForward refresh={rows} />

      <details className="collection-diagnostics">
        <summary>Confidence calibration and provider diagnostics</summary>
        <p className="ai-sub">These figures describe the saved verdict sample. Strategy validation has separate requirements.</p>
        {!cal ? <p className="ai-sub" role="status">{calibrationError ? "Calibration is unavailable." : "Loading calibration…"}</p> : <>
      <section className="ai-block" aria-labelledby="cal-title">
        <h2 id="cal-title">Calibration by confidence</h2>
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Calibration by confidence">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Rule Confidence Band</th>
                <th scope="col">Sample Count</th>
                <th scope="col">Calibration Result</th>
              </tr>
            </thead>
            <tbody>
              {(["high", "medium", "low"] as const).map((k) => (
                <tr key={k}>
                  <th scope="row">
                    <span className="cv-band">{k.toUpperCase()}</span>
                  </th>
                  <td>{cal.buckets[k].n} verdicts</td>
                  <td>
                    <BucketCell b={cal.buckets[k]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="vd-flag" role="note" data-open={cal.strong_gate.open}>
          <strong>“Strong” confidence label {cal.strong_gate.open ? "available" : "locked"}.</strong> {cal.strong_gate.reason}.
        </p>
      </section>

      {/* Calibration Curve Visual Meter */}
      <section className="ai-block" aria-labelledby="curve-title">
        <h2 id="curve-title">Confidence Calibration Curve</h2>
        <ol className="cv" aria-label="Win rate by confidence score band">
          {(cal.curve ?? []).map((b) => (
            <li key={b.band} data-ok={b.status === "ok"}>
              <span className="cv-band">{b.band}</span>
              {b.status === "ok" && typeof b.win_rate === "number"
                ? <span className="cv-bar" aria-hidden="true"><span style={{ width: `${Math.round(b.win_rate * 100)}%` }} /></span>
                : <span />}
              <span className="cv-val">
                <BucketCell b={b} />
              </span>
            </li>
          ))}
        </ol>
      </section>
        </>}

      <section className="ai-block" aria-labelledby="bd-title">
        <div className="section-heading">
          <div>
            <h2 id="bd-title">Dimensional Breakdown</h2>
            <p className="ai-sub">Group recorded outcomes by setup, timeframe, or model. Each group has its own sample size.</p>
          </div>
          <label className="ai-sub group-by-label">
            <span>Group by </span>
            <select value={by} onChange={(e) => setBy(e.target.value)} className="chart-compare">
              <option value="setup">Setup Type</option>
              <option value="asset">Asset Class</option>
              <option value="timeframe">Timeframe</option>
              <option value="pattern">Chart Pattern</option>
              <option value="wave_type">Elliott Wave Type</option>
              <option value="provider">Provider and Model</option>
              <option value="band">Confidence Band</option>
              <option value="side">Side (Long vs Short)</option>
            </select>
          </label>
        </div>

        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Breakdown of live verdicts">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Dimension Group</th>
                <th scope="col">Outcome & Win Rate</th>
              </tr>
            </thead>
            <tbody>
              {!groups ? <tr><td colSpan={2}>{breakdown?.by === by ? "Breakdown unavailable." : "Loading breakdown…"}</td></tr> : null}
              {groups && Object.keys(groups).length === 0 ? (
                <tr>
                  <td colSpan={2}>No resolved verdicts yet for this dimension.</td>
                </tr>
              ) : null}
              {Object.entries(groups ?? {}).map(([k, g]) => (
                <tr key={k}>
                  <th scope="row">{k}</th>
                  <td>
                    <BucketCell b={g} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Provider & Model Scoreboard */}
      <section className="ai-block" aria-labelledby="cmp-title">
        <h2 id="cmp-title">Provider and engine activity</h2>
        <p className="ai-sub">Audit model execution speed, validator rejections, and plan generation reliability.</p>
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Provider and model comparison">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Provider · Model</th>
                <th scope="col">Verdicts</th>
                <th scope="col">Calls (Failed)</th>
                <th scope="col">Validator Rejections</th>
                <th scope="col">Mean Latency</th>
                <th scope="col">Ledger Outcomes</th>
              </tr>
            </thead>
            <tbody>
              {cmp === null ? <tr><td colSpan={6}>{comparisonError ? "Provider activity is unavailable." : "Loading provider activity…"}</td></tr> : null}
              {cmp?.length === 0 ? (
                <tr>
                  <td colSpan={6}>No model requests logged yet.</td>
                </tr>
              ) : null}
              {cmp?.map((c) => (
                <tr key={`${c.provider}|${c.model}`}>
                  <th scope="row">
                    <strong>{c.model ? `${c.provider} · ${c.model}` : c.provider}</strong>
                  </th>
                  <td>
                    {c.verdicts} ({c.with_plan} with trade plan)
                  </td>
                  <td>
                    {c.calls} ({c.call_failures})
                  </td>
                  <td>{c.validation_failures}</td>
                  <td>{c.mean_ms === null ? "—" : `${c.mean_ms} ms`}</td>
                  <td>
                    <BucketCell b={c.outcomes} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </details>
    </div>
  );
}
