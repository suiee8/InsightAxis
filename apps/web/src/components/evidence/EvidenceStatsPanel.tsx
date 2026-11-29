"use client";

import { useEffect, useId, useState } from "react";
import { useDashboard } from "@/lib/dashboard-store";

export interface EvidenceSeries {
  resolved: number;
  open: number;
  decisions: number;
  mean_r: number | null;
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
  min_sharpe_trades: number;
  replay: EvidenceSeries;
  paper: EvidenceSeries;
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
    last_error: string | null;
  };
}

type ReplayJob = { status: "idle" | "busy" | "running" | "done" | "failed"; detail?: string };
type Snapshot = { key: string; data?: EvidenceStats; job?: ReplayJob; error?: string };

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : `HTTP ${response.status}`);
  return body as T;
}

const fmtR = (value: number | null) => value === null ? "Unavailable" : `${value.toFixed(2)}R`;
const fmtPct = (value: number) => `${(value * 100).toFixed(1)}%`;
const fmtHits = (level: KeyLevelRate) => level.rate === null ? "0 eligible trades" : `${level.hits}/${level.eligible} (${fmtPct(level.rate)})`;

function Measures({ series, minimum }: { series: EvidenceSeries; minimum: number }) {
  if (!series.resolved) return null;
  return (
    <dl className="evidence-measures">
      <div><dt>Mean after costs</dt><dd>{fmtR(series.mean_r)}</dd></div>
      <div><dt>Max drawdown</dt><dd>{fmtR(series.drawdown_r)}</dd></div>
      <div><dt>Volatility per trade</dt><dd>{fmtR(series.volatility_r)}</dd></div>
      <div>
        <dt>Sharpe per trade</dt>
        <dd>{series.sharpe === null ? series.resolved < minimum ? `Needs ${minimum} trades` : "Unavailable" : series.sharpe.toFixed(2)}
          {series.sharpe_95 ? ` (95% CI ${series.sharpe_95.map((n) => n.toFixed(2)).join(" to ")})` : ""}
        </dd>
      </div>
      <div><dt>Time exposed</dt><dd>{series.exposure_fraction === null ? "Unavailable" : fmtPct(series.exposure_fraction)}</dd></div>
      <div><dt>BTC regime coverage</dt><dd>{series.regime_coverage.bull} bull · {series.regime_coverage.bear} bear · {series.regime_coverage.sideways} sideways · {series.regime_coverage.unknown} unknown</dd></div>
      <div><dt>Target 1 hit</dt><dd>{fmtHits(series.target1)}</dd></div>
      <div><dt>Stop hit</dt><dd>{fmtHits(series.stop)}</dd></div>
    </dl>
  );
}

export function EvidenceStatsPanel({ title = "Market evidence" }: { title?: string }) {
  const market = useDashboard((s) => s.selected);
  const timeframe = useDashboard((s) => s.tf);
  const key = new URLSearchParams({ venue: market.venue, symbol: market.symbol, timeframe }).toString();
  const titleId = useId();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [action, setAction] = useState<{ key: string; pending: boolean; error?: string } | null>(null);
  const [version, setVersion] = useState(0);
  const current = snapshot?.key === key ? snapshot : null;
  const command = action?.key === key ? action : null;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const [data, job] = await Promise.all([
          readJson<EvidenceStats>(`/api/v1/evidence/stats?${key}`, { signal: controller.signal }),
          readJson<ReplayJob>(`/api/evidence/replay?${key}`, { signal: controller.signal }),
        ]);
        if (!controller.signal.aborted) setSnapshot({ key, data, job });
      } catch (error) {
        if (!controller.signal.aborted) setSnapshot({ key, error: error instanceof Error ? error.message : "Evidence unavailable." });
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
        body: JSON.stringify({ venue: market.venue, symbol: market.symbol, timeframe, enabled }),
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
        <p className="ai-sub">{market.symbol} · {market.venue} · {timeframe}</p>
      </header>
      {!current ? <p role="status">Loading evidence…</p> : null}
      {current?.error ? <p role="status">Could not load evidence ({current.error}). <button className="button mini-btn" onClick={() => setVersion((v) => v + 1)}>Retry</button></p> : null}
      {data?.market_state ? (
        <p className="ai-sub">
          Cached close {data.market_state.close.toLocaleString(undefined, { maximumFractionDigits: 8 })}
          {data.market_state.change_fraction !== null ? ` · ${fmtPct(data.market_state.change_fraction)} vs prior bar` : ""}
          {" · "}{new Date(data.market_state.closed_at).toLocaleString()} · BTC regime {data.market_state.btc_regime}
        </p>
      ) : data ? <p className="ai-sub">0 cached recent closes for the market snapshot.</p> : null}
      {data ? (
        <div className="evidence-streams">
          <div>
            <h3>Pre-holdout replay</h3>
            <p className="ai-sub">{data.replay_id ? `${data.replay.resolved} resolved out-of-sample trades · ${data.replay.decisions} decisions` : "0 completed bounded replays for this market."}</p>
            {data.replay_id && !data.replay.resolved ? <p className="ai-sub">Replay finished with zero resolved out-of-sample trades.</p> : null}
            <Measures series={data.replay} minimum={data.min_sharpe_trades} />
            {!data.replay_id || job?.status === "failed" ? (
              <button className="button mini-btn" type="button" disabled={command?.pending || job?.status === "running" || job?.status === "busy"} onClick={() => void submit("replay")}>Queue pre-holdout replay</button>
            ) : null}
            {job?.status === "running" || job?.status === "busy" ? <p className="ai-sub" role="status">A bounded replay is running. Only one market can run at a time.</p> : null}
            {job?.detail ? <p className="ai-sub" role="status">{job.detail}</p> : null}
          </div>
          <div>
            <h3>Forward paper</h3>
            <p className="ai-sub">{data.paper.resolved} resolved · {data.paper.open} open paper positions.</p>
            {!data.paper.resolved ? <p className="ai-sub">{data.tracking.enabled ? "Waiting for eligible live plans to resolve." : "Start logging to collect prospective observations."}</p> : null}
            {data.tracking.elapsed_ms !== null ? <p className="ai-sub">Forward clock · {Math.floor(data.tracking.elapsed_ms / 3_600_000)}h {Math.floor(data.tracking.elapsed_ms / 60_000) % 60}m since first enabled.</p> : null}
            {data.tracking.missed_bars > 0 ? <p className="ai-sub">Catch-up · {data.tracking.missed_bars} missed intervals skipped.</p> : null}
            {data.tracking.last_error ? <p className="ai-sub" role="status">{data.tracking.last_error}</p> : null}
            <Measures series={data.paper} minimum={data.min_sharpe_trades} />
            <button className="button mini-btn" type="button" disabled={command?.pending} onClick={() => void submit("paper", !data.tracking.enabled)}>
              {data.tracking.enabled ? "Pause paper logging" : "Start paper logging"}
            </button>
          </div>
        </div>
      ) : null}
      {command?.error ? <p className="ai-sub" role="alert">{command.error}</p> : null}
    </section>
  );
}
