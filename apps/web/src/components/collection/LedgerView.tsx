"use client";

import { edgeStatus, PAPER_ONLY, type EdgeStatus } from "@/components/EdgeStatus";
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
  status: "open" | "resolved" | "no_plan";
  outcome: "tp" | "sl" | "invalidated" | "expired" | null;
  r: number | null;
  ambiguous: boolean;
  bars_seen: number;
  horizon_bars: number;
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
};

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

function BucketCell({ b }: { b: Bucket }) {
  if (b.status !== "ok") return <span className="bucket-muted">insufficient data ({b.n} of {b.needed ?? 30} resolved)</span>;
  if (b.mean_r === undefined) return <span>n={b.n}</span>;
  return (
    <span className="bucket-highlight">
      <strong>{pct(b.win_rate ?? 0)}</strong> won (95% range {pct(b.win_rate_ci?.[0] ?? 0)} to {pct(b.win_rate_ci?.[1] ?? 0)}), mean <strong>{(b.mean_r ?? 0).toFixed(2)}R</strong> (n={b.n})
    </span>
  );
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const base = path.startsWith("?") ? "/api/v1/ledger" : "/api/v1/evidence/stats";
  const res = await fetch(`${base}${path}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function fetchLedger(signal?: AbortSignal) {
  return Promise.all([
    get<{ rows: Row[] }>("?limit=500", signal),
    get<Calibration>("/calibration", signal),
    get<{ rows: Compare[] }>("/comparison", signal),
  ]);
}

const filters = [["symbol", "Asset"], ["timeframe", "Timeframe"], ["setup", "Setup"], ["outcome", "Outcome"], ["source", "Source"]] as const;

function exportRows(rows: Row[]) {
  const keys = ["verdict_id", "created_at", "venue", "symbol", "timeframe", "setup", "source", "provider_label", "model", "status", "outcome", "r", "packet_hash", "engine_fingerprint"] as const;
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    const safe = typeof value === "string" && /^[\s=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const lines = [
    [...keys, "tags", "notes"].join(","),
    ...rows.map((row) => [...keys.map((key) => row[key]), row.annotation?.tags.join(", "), row.annotation?.notes].map(cell).join(",")),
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
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [by, setBy] = useState("setup");
  const [groups, setGroups] = useState<Record<string, Bucket> | null>(null);

  // Filters for verdicts table
  const [scopes, setScopes] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "resolved" | "with_plan">("all");

  useEffect(() => {
    if (!rows) return;
    const controller = new AbortController();
    get<{ groups: Record<string, Bucket> }>(`/breakdown?by=${by}`, controller.signal)
      .then(({ groups }) => {
        if (!controller.signal.aborted) setGroups(groups);
      })
      .catch(() => {
        if (!controller.signal.aborted) setGroups({});
      });
    return () => controller.abort();
  }, [by, rows]);

  const updateLedger = useCallback(([verdicts, calibration, comparison]: Awaited<ReturnType<typeof fetchLedger>>) => {
    setRows(verdicts.rows);
    setCal(calibration);
    setCmp(comparison.rows);
    onCalibration(calibration);
  }, [onCalibration]);

  useEffect(() => {
    const controller = new AbortController();
    fetchLedger(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) updateLedger(result);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : "Could not load the ledger.");
          onCalibration(null);
        }
      });
    return () => controller.abort();
  }, [onCalibration, updateLedger]);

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
      updateLedger(await fetchLedger());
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

  if (error) return <p className="vd-error">Could not load the ledger ({error}).</p>;
  if (!rows || !cal || !cmp) return <p className="ai-sub loading-block">Loading ledger data…</p>;

  return (
    <div className="ledger-container">
      {/* Executive Ledger Intelligence Strip */}
      <div className="ledger-kpi-strip">
        <div className="kpi-card">
          <span className="kpi-label">Resolved Trades</span>
          <div className="kpi-value">{cal.resolved}</div>
          <span className="kpi-sub">{cal.open} in-flight / open</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">High Confidence Win Rate</span>
          <div className="kpi-value">
            {cal.buckets.high?.status === "ok" ? pct(cal.buckets.high.win_rate ?? 0) : "Calibrating"}
          </div>
          <span className="kpi-sub">
            {cal.buckets.high?.status === "ok" ? `${cal.buckets.high.mean_r?.toFixed(2)}R mean` : `${cal.buckets.high?.n ?? 0}/${cal.min_samples} samples`}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Strong Gate Status</span>
          <div className="kpi-value">
            <span className="badge" data-state={cal.strong_gate.open ? "live" : "offline"}>
              {cal.strong_gate.open ? "Unlocked" : "Locked"}
            </span>
          </div>
          <span className="kpi-sub">{cal.strong_gate.open ? "Calibration threshold met" : "Awaiting calibration threshold"}</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Ledger Audit</span>
          <button
            type="button"
            className="button primary mini-btn"
            onClick={() => void check()}
            disabled={busy}
          >
            <Icon name="pulse" />
            {busy ? "Resolving…" : "Check Open Now"}
          </button>
          <span className="kpi-sub">Auto-checks every 5 mins</span>
        </div>
      </div>

      {note ? (
        <div className="ai-warn" role="status">
          <Icon name="pulse" /> {note}
        </div>
      ) : null}

      {/* Main Tracked Verdicts Section */}
      <section className="ai-block" aria-labelledby="rows-title">
        <div className="section-heading">
          <div>
            <h2 id="rows-title">Tracked Verdicts & Outcome Ledger</h2>
          </div>
          <span className="badge" data-state="live">
            {filteredRows.length} {filteredRows.length === 1 ? "Record" : "Records"}
          </span>
        </div>

        {/* Ledger Filter Toolbar */}
        <div className="collection-control-bar">
          <div className="collection-search-wrap">
            <Icon name="atlas" />
            <input
              type="search"
              placeholder="Filter by market (e.g. BTC, 1h, binance)…"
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
              { id: "open", label: "Open Positions" },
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
          <p className="ai-empty">No matching verdicts found. Adjust your filters or run an analysis on the dashboard.</p>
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
                  <th scope="col">Return (R)</th>
                  <th scope="col">Saved details</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r) => {
                  const isPositive = (r.r ?? 0) > 0;
                  const isNegative = (r.r ?? 0) < 0;

                  return (
                    <tr key={r.verdict_id}>
                      <td>{when(r.created_at)}</td>
                      <th scope="row">
                        {r.symbol} · {r.timeframe.toUpperCase()}
                      </th>
                      <td>
                        <span className="inline-bias" data-bias={r.bias}>
                          {r.bias.replace("_", " ")}
                        </span>
                        , {r.confidence}
                        <small className="ai-meta">
                          {r.source === "model" && r.provider_label ? `${r.provider_label} · ${r.model}` : "Engine only"}
                        </small>
                      </td>
                      <td>{edgeStatus(r.edge_status) === "Unvalidated" ? PAPER_ONLY : edgeStatus(r.edge_status)}</td>
                      <td>
                        {r.side ? (
                          <div className="plan-inline-pill">
                            <strong>{r.side.toUpperCase()}</strong> @ {r.entry?.toFixed(2)} | Stop: {r.stop?.toFixed(2)} | TP: {r.target1?.toFixed(2)}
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
                            {OUTCOME[r.outcome ?? ""] ?? r.outcome}
                            {r.ambiguous ? " (ambiguous)" : ""}
                          </span>
                        )}
                        {r.paper_note ? <small className="ai-sub">{r.paper_note}</small> : null}
                      </td>
                      <td>
                        {r.r !== null ? (
                          <span className={`r-pill ${isPositive ? "pos" : isNegative ? "neg" : "neutral"}`}>
                            {r.r >= 0 ? "+" : ""}{r.r.toFixed(2)}R
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <RecordAnnotation id={r.verdict_id} initial={r.annotation} saved={(annotation) =>
                          setRows((existing) => existing?.map((row) => row.verdict_id === r.verdict_id ? { ...row, annotation } : row) ?? null)} />
                        <details><summary>Provenance</summary>
                          <small className="ai-meta">{r.venue} · {r.setup ?? "No setup"} · {r.source}</small>
                          <small className="ai-meta">Verdict {r.verdict_id}</small>
                          <small className="ai-meta">Packet {r.packet_hash}</small>
                          <small className="ai-meta">Engine {r.engine_fingerprint ?? "Unrecorded"}</small>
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

      {/* Forward Paper Test Section */}
      <PaperForward refresh={rows} />

      {/* Calibration by Confidence Section */}
      <section className="ai-block" aria-labelledby="cal-title">
        <h2 id="cal-title">Calibration by Confidence</h2>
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
          <strong>Strong is {cal.strong_gate.open ? "unlocked" : "locked"}.</strong> {cal.strong_gate.reason}.
        </p>
      </section>

      {/* Calibration Curve Visual Meter */}
      <section className="ai-block" aria-labelledby="curve-title">
        <h2 id="curve-title">Confidence Calibration Curve</h2>
        <ol className="cv" aria-label="Win rate by confidence score band">
          {(cal.curve ?? []).map((b) => (
            <li key={b.band} data-ok={b.status === "ok"}>
              <span className="cv-band">{b.band}</span>
              <span className="cv-bar" aria-hidden="true">
                <span style={{ width: b.status === "ok" ? `${Math.round((b.win_rate ?? 0) * 100)}%` : "0%" }} />
              </span>
              <span className="cv-val">
                <BucketCell b={b} />
              </span>
            </li>
          ))}
        </ol>
      </section>

      {/* Multi-Dimensional Breakdown */}
      <section className="ai-block" aria-labelledby="bd-title">
        <div className="section-heading">
          <div>
            <h2 id="bd-title">Dimensional Breakdown</h2>
            <p className="ai-sub">Inspect edge across market setups, chart patterns, timeframes, or provider models.</p>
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
        <h2 id="cmp-title">AI Provider & Engine Scoreboard</h2>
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
              {cmp.length === 0 ? (
                <tr>
                  <td colSpan={6}>No model requests logged yet.</td>
                </tr>
              ) : null}
              {cmp.map((c) => (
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
    </div>
  );
}
