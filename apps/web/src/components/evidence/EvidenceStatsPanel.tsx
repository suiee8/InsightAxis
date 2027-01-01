"use client";

import Link from "next/link";
import { WindowComparison, type WindowStudy } from "./WindowComparison";
import { useEffect, useId, useState } from "react";
import { useDashboard } from "@/lib/dashboard-store";

export interface EvidenceSeries {
  resolved: number;
  open: number;
  decisions: number;
  mean_r: number | null;
  mean_r_95: [number, number] | null;
  win_rate: number | null;
  win_95: [number, number] | null;
  annualized_daily_volatility_r: number | null;
  profit_factor: number | null;
  average_holding_hours: number | null;
  regime_days: Record<"bull" | "bear" | "sideways" | "unknown", number>;
  drawdown_r: number | null;
  volatility_r: number | null;
  sharpe: number | null;
  sharpe_95: [number, number] | null;
  exposure_fraction: number | null;
  regime_coverage: Record<"bull" | "bear" | "sideways" | "unknown", number>;
  target1: KeyLevelRate;
  stop: KeyLevelRate;
}

interface KeyLevelRate {
  eligible: number;
  hits: number;
  rate: number | null;
}

interface EvidenceStats {
  replay_id: string | null;
  window_study: WindowStudy | null;
  min_sharpe_trades: number;
  replay: EvidenceSeries;
  paper: EvidenceSeries;
  replay_provenance: {
    venue_data: string;
    fingerprint: string;
    code_commit: string;
    data_sha256: string;
    archive_receipt_sha256: string;
    first_ms: number;
    last_ms: number;
    fee_bps: number;
    slippage_bps: number;
  } | null;
  stress: Record<string, EvidenceSeries>;
  market_state: {
    close: number;
    closed_at: number;
    change_fraction: number | null;
    btc_regime: "bull" | "bear" | "sideways" | "unknown";
  } | null;
  tracking: {
    enabled: boolean;
    started_at: number | null;
    elapsed_ms: number | null;
    last_kind: "live" | "catch_up" | null;
    missed_bars: number;
    catch_up_rows: number;
    estimated_remaining_ms: number | null;
    forward_target: number;
    drift_status: "needs_reference" | "needs_live_trades" | "within_reference" | "outside_reference";
    drift_min_trades: number;
    comparable_resolved: number;
    last_error: string | null;
  };
}

type ReplayJob = { status: "idle" | "busy" | "running" | "done" | "failed" | "unavailable"; detail?: string; completed?: number; total?: number };
type Snapshot = { key: string; data?: EvidenceStats; job?: ReplayJob; error?: string };

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : `HTTP ${response.status}`);
  return body as T;
}

const requests = new Map<string, Promise<[EvidenceStats, ReplayJob]>>();
function loadScope(key: string) {
  const active = requests.get(key);
  if (active) return active;
  const signal = AbortSignal.timeout(10_000);
  const request = Promise.all([
    readJson<EvidenceStats>(`/api/v1/evidence/stats?${key}`, { signal }),
    readJson<ReplayJob>(`/api/evidence/replay?${key}`, { signal }).catch((): ReplayJob => ({
      status: "unavailable", detail: "Replay status unavailable. Saved statistics are shown separately.",
    })),
  ]).finally(() => requests.delete(key));
  requests.set(key, request);
  return request;
}

const fmtR = (value: number | null) => value === null ? "Unavailable" : `${value.toFixed(2)}R`;
const fmtPct = (value: number) => `${(value * 100).toFixed(1)}%`;
const fmtHits = (level: KeyLevelRate) => level.rate === null ? `${level.eligible} of 30 collected` : `${level.hits}/${level.eligible} (${fmtPct(level.rate)})`;

const coverage = (counts: EvidenceSeries["regime_coverage"]) =>
  Object.entries(counts).map(([label, n]) => `${n} ${label}`).join(" · ");
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const interval = (value: [number, number] | null, format: (n: number) => string) =>
  value ? ` (95% CI ${value.map(format).join(" to ")})` : "";

function Measures({ series, minimum }: { series: EvidenceSeries; minimum: number }) {
  if (series.resolved < minimum) return (
    <>
      <p className="ai-sub">{series.resolved} of {minimum} trades collected. Mean R, win rate, drawdown, volatility and Sharpe are unavailable.</p>
      {series.exposure_fraction === null ? null : (
        <dl className="evidence-measures">
          <div><dt>Observed time exposed</dt><dd>{fmtPct(series.exposure_fraction)}</dd></div>
          <div><dt>BTC regime days</dt><dd>{coverage(series.regime_days)}</dd></div>
          <div><dt>Trades by BTC regime</dt><dd>{coverage(series.regime_coverage)}</dd></div>
        </dl>
      )}
    </>
  );
  return (
    <dl className="evidence-measures">
      <div><dt>Mean after costs</dt><dd>{fmtR(series.mean_r)}{interval(series.mean_r_95, fmtR)}</dd></div>
      <div><dt>Max drawdown</dt><dd>{fmtR(series.drawdown_r)}</dd></div>
      <div><dt>Win rate</dt><dd>{series.win_rate === null ? "Unavailable" : fmtPct(series.win_rate)}{interval(series.win_95, fmtPct)}</dd></div>
      <div><dt>Annualized daily R volatility</dt><dd>{fmtR(series.annualized_daily_volatility_r)}</dd></div>
      <div><dt>Volatility per trade</dt><dd>{fmtR(series.volatility_r)}</dd></div>
      <div>
        <dt>Sharpe per trade</dt>
        <dd>{series.sharpe === null ? series.resolved < minimum ? `Needs ${minimum} trades` : "Unavailable" : series.sharpe.toFixed(2)}
          {series.sharpe_95 ? ` (95% CI ${series.sharpe_95.map((n) => n.toFixed(2)).join(" to ")})` : ""}
        </dd>
      </div>
      <div><dt>Time exposed</dt><dd>{series.exposure_fraction === null ? "Unavailable" : fmtPct(series.exposure_fraction)}</dd></div>
      <div><dt>BTC regime coverage</dt><dd>{coverage(series.regime_coverage)}</dd></div>
      <div><dt>Target 1 hit</dt><dd>{fmtHits(series.target1)}</dd></div>
      <div><dt>Stop hit</dt><dd>{fmtHits(series.stop)}</dd></div>
    </dl>
  );
}

export function EvidenceStatsPanel({ title = "Market evidence", browseArchive = false, comparison = false }: { title?: string; browseArchive?: boolean; comparison?: boolean }) {
  const selected = useDashboard((s) => s.selected);
  const [archivedMarket, setArchivedMarket] = useState("");
  const [archiveSymbols, setArchiveSymbols] = useState<string[]>([]);
  const market = archivedMarket ? { venue: "binance", symbol: archivedMarket } : selected;
  const chartTimeframe = useDashboard((s) => s.tf);
  const [scope, setScope] = useState<"4h" | "1d" | null>(null);
  const timeframe = scope ?? (chartTimeframe === "1d" ? "1d" : "4h");
  const key = new URLSearchParams({ venue: market.venue, symbol: market.symbol, timeframe }).toString();
  const titleId = useId();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [action, setAction] = useState<{ key: string; pending: boolean; error?: string } | null>(null);
  const [version, setVersion] = useState(0);
  const current = snapshot?.key === key ? snapshot : null;
  const command = action?.key === key ? action : null;

  useEffect(() => {
    if (!browseArchive) return;
    const controller = new AbortController();
    void readJson<{ replay_symbols: string[] }>("/api/v1/evidence/health", { signal: controller.signal })
      .then((health) => setArchiveSymbols(health.replay_symbols))
      .catch(() => {});
    return () => controller.abort();
  }, [browseArchive]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const [data, job] = await loadScope(key);
        if (!controller.signal.aborted) setSnapshot({ key, data, job });
      } catch (error) {
        if (!controller.signal.aborted) setSnapshot({ key, error: error instanceof TypeError ? "The evidence API is unreachable. Retry this read safely." : "Saved evidence could not load." });
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, version]);

  async function submit(kind: "replay" | "paper", enabled?: boolean) {
    setAction({ key, pending: true });
    try {
      await readJson(kind === "replay" ? "/api/evidence/replay" : "/api/v1/evidence/paper/watch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venue: market.venue, symbol: market.symbol, timeframe, ...(kind === "replay" ? {} : { enabled }) }),
      });
      setAction({ key, pending: false });
      setVersion((v) => v + 1);
    } catch (error) {
      setAction({ key, pending: false, error: error instanceof Error ? error.message : "Request failed." });
    }
  }

  const data = current?.data;
  const job = current?.job;
  return (
    <section className="evidence-panel" data-testid="evidence-panel" aria-labelledby={titleId}>
      <header>
        <h2 id={titleId}>{title}</h2>
        <p className="ai-sub">{market.symbol} · {market.venue}</p>
        {browseArchive && archiveSymbols.length ? (
          <label className="ai-sub">Archive market{" "}
            <select value={archivedMarket} onChange={(e) => setArchivedMarket(e.target.value)}>
              <option value="">Follow workspace market</option>
              {archiveSymbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}
            </select>
          </label>
        ) : null}
        <label className="ai-sub">Evidence interval{" "}
          <select value={timeframe} onChange={(e) => setScope(e.target.value === "1d" ? "1d" : "4h")}>
            <option value="4h">4h</option>
            <option value="1d">1d</option>
          </select>
        </label>
      </header>
      {!current ? <p role="status">Loading evidence…</p> : null}
      {current?.error ? <p role="status">Could not load evidence ({current.error}). <button className="button mini-btn" onClick={() => setVersion((v) => v + 1)}>Retry</button></p> : null}
      {data?.market_state ? (
        <p className="ai-sub">
          Cached close {data.market_state.close.toLocaleString(undefined, { maximumFractionDigits: 8 })}
          {data.market_state.change_fraction !== null ? ` · ${fmtPct(data.market_state.change_fraction)} vs prior bar` : ""}
          {" · "}{new Date(data.market_state.closed_at).toLocaleString()} · BTC regime {data.market_state.btc_regime}
        </p>
      ) : data ? <p className="ai-sub">0 cached recent closes for the live market snapshot.</p> : null}
      {data ? (
        <div className="evidence-streams">
          <div>
            <h3>Pre-holdout replay</h3>
            <p className="ai-sub" data-testid="replay-count">{data.replay_id ? `${data.replay.resolved} resolved ${data.window_study ? "full-window" : "out-of-sample"} trades · ${data.replay.decisions} decisions` : "0 completed full-history replays for this market."}</p>
            {data.replay_id && !data.replay.resolved ? <p className="ai-sub">Replay finished with zero resolved out-of-sample trades.</p> : null}
            <Measures series={data.replay} minimum={data.min_sharpe_trades} />
            {data.replay_provenance ? (
              <details>
                <summary>Cost stress and provenance</summary>
                <p className="ai-sub">{data.replay_provenance.venue_data} · {utcDay(data.replay_provenance.first_ms)} to {utcDay(data.replay_provenance.last_ms)} UTC · engine {data.replay_provenance.fingerprint}</p>
                <p className="ai-sub">{data.replay_provenance.fee_bps} bp fee + {data.replay_provenance.slippage_bps} bp slippage per side. Perpetual funding omitted.</p>
                <dl className="evidence-measures">
                  {Object.entries(data.stress).map(([label, series]) => (
                    <div key={label}><dt>{label} costs</dt><dd>{series.resolved} resolved · mean {fmtR(series.mean_r)} · Sharpe {series.sharpe?.toFixed(2) ?? "Unavailable"}</dd></div>
                  ))}
                  <div><dt>Code commit</dt><dd><code>{data.replay_provenance.code_commit}</code></dd></div>
                  <div><dt>Data SHA-256</dt><dd><code>{data.replay_provenance.data_sha256}</code></dd></div>
                  <div><dt>Receipt SHA-256</dt><dd><code>{data.replay_provenance.archive_receipt_sha256}</code></dd></div>
                </dl>
              </details>
            ) : null}
            {!data.replay_id || job?.status === "failed" ? (
              <button className="button mini-btn" type="button" disabled={command?.pending || job?.status === "unavailable" || job?.status === "running" || job?.status === "busy"} onClick={() => void submit("replay")}>Queue full-history replay</button>
            ) : null}
            {job?.status === "running" || job?.status === "busy" ? <p className="ai-sub" role="status">{job.total ? `Replay decisions checkpointed: ${job.completed ?? 0} of ${job.total}.` : "One archive replay runs at a time."}</p> : null}
            {job?.detail ? <p className="ai-sub" role="status">{job.detail} <Link href="/evidence#archive">View archive coverage</Link></p> : null}
          </div>
          <div>
            <h3>Forward paper</h3>
            <p className="ai-sub" data-testid="paper-clock">Forward clock · {data.paper.resolved} of {data.tracking.forward_target} live trades resolved · {data.paper.open} open.</p>
            {!data.paper.resolved ? <p className="ai-sub">{data.tracking.enabled ? "Waiting for eligible live plans to resolve." : "Start logging to collect prospective observations."}</p> : null}
            {data.tracking.elapsed_ms !== null ? <p className="ai-sub">Tracking for {Math.floor(data.tracking.elapsed_ms / 3_600_000)}h {Math.floor(data.tracking.elapsed_ms / 60_000) % 60}m since first enabled.</p> : null}
            <p className="ai-sub">Estimated time to {data.tracking.forward_target} · {data.tracking.estimated_remaining_ms === null ? "Waiting for a live resolution rate" : `${Math.ceil(data.tracking.estimated_remaining_ms / 86_400_000)} days at the observed rate`}.</p>
            <p className="ai-sub">Drift · {{
              needs_reference: "Awaiting a replay interval from at least 30 resolved trades",
              needs_live_trades: `${data.tracking.comparable_resolved} of ${data.tracking.drift_min_trades} comparable live trades collected`,
              within_reference: "Within replay interval",
              outside_reference: "Crossed the replay interval",
            }[data.tracking.drift_status]}.</p>
            {data.tracking.missed_bars > 0 ? <p className="ai-sub">Catch-up · {data.tracking.catch_up_rows} closed bars recorded across {data.tracking.missed_bars} missed intervals. Catch-up adds zero live trades.</p> : null}
            {data.tracking.last_error ? <p className="ai-sub" role="status">{data.tracking.last_error}</p> : null}
            <Measures series={data.paper} minimum={data.min_sharpe_trades} />
            <button className="button mini-btn" type="button" disabled={command?.pending} onClick={() => void submit("paper", !data.tracking.enabled)}>
              {data.tracking.enabled ? "Pause paper logging" : "Start paper logging"}
            </button>
          </div>
        </div>
      ) : null}
      {comparison && data?.window_study ? <WindowComparison study={data.window_study} /> : null}
      {comparison && data?.replay_id && !data.window_study ? <p className="ai-sub">Daily benchmark comparison is pending for this window.</p> : null}
      {command?.error ? <p className="ai-sub" role="alert">{command.error}</p> : null}
    </section>
  );
}
