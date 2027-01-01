"use client";

import { useEffect, useState } from "react";
import { intervalLabel, numberLabel, timeLabel, type Batch, type Coverage, type Freshness, type ScopeSummary, type Phase12Index } from "@/lib/phase12";
import { useDashboard } from "@/lib/dashboard-store";
import { ArchiveInventory } from "@/app/data-health/ArchiveInventory";
import { Provenance } from "./Provenance";
import { BenchmarkHeadline } from "./BenchmarkHeadline";
import { SeriesSummary } from "./Series";
import { CostDrag, ReplayHeatmap, ReplayMeaning } from "./ReplayEvidence";
import { phase12Json, usePhase12 } from "./usePhase12";

type ReplayJob = { status: string; completed?: number; total?: number; detail?: string };
const archiveStart = "2021-10-01";
const archiveEnd = "2025-03-01";
const days = (ms: number) => ms / 86_400_000;
const marketSymbol = (row: Coverage) => `${row.symbol.replace(/USDT$/, "/USDT")}${row.market === "um" ? ":USDT" : ""}`;
const spanMonths = (from: string, into: string) => {
  const [fromYear = 0, fromMonth = 0] = from.split("-").map(Number);
  const [toYear = 0, toMonth = 0] = into.split("-").map(Number);
  return (toYear - fromYear) * 12 + toMonth - fromMonth;
};

function BatchProgress({ batch }: { batch: Batch }) {
  const finished = batch.jobs.filter((item) => ["done", "reused"].includes(item.status)).length;
  const failures = batch.jobs.filter((item) => item.status === "failed");
  const active = batch.jobs.find((item) => item.status === "running");
  return (
    <section className="evidence-panel" aria-label="Replay seed progress">
      <h3>Local replay batch</h3>
      <p role="status">{finished} of {batch.jobs.length} receipt-verified scopes saved
        {batch.eta_seconds != null ? ` · about ${Math.max(1, Math.ceil(batch.eta_seconds / 60))} min remaining` : ""}.</p>
      <progress max={batch.jobs.length || 1} value={finished} aria-label="Completed replay scopes" />
      {active && <p className="ai-sub">{active.symbol} · {active.timeframe}
        {active.total ? ` · ${active.completed ?? 0} of ${active.total} decisions checkpointed` : " · checking receipts"}</p>}
      {failures.length ? <details><summary>{failures.length} scope failures</summary>
        <ul>{failures.map((item) => <li key={`${item.symbol}:${item.timeframe}`}>{item.symbol} · {item.timeframe} · {item.detail}</li>)}</ul>
      </details> : null}
    </section>
  );
}

function PaperWatchStatus({ index }: { index: Phase12Index }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const watchers = index.watches.filter((scope) => scope.enabled);
  const defaultsRunning = watchers.filter((scope) => scope.venue === "binance"
    && ["BTC/USDT", "ETH/USDT"].includes(scope.symbol) && ["4h", "1d"].includes(scope.timeframe)).length === 4;
  const earliest = Math.min(...watchers.map((w) => w.started_at ?? index.updated));
  const elapsed = Number.isFinite(earliest) ? days(index.updated - earliest) : 0;
  const n = index.watched_paper?.n ?? 0;
  const rate = elapsed > 0 && n >= index.minimum ? n / elapsed : null;
  const eta = (target: number) => n >= target ? "Reached"
    : rate ? `About ${Math.ceil((target - n) / rate)} days at the observed pace · n=${n}` : "Awaiting resolutions";
  async function update() {
    setBusy(true);
    try {
      const response = await fetch("/api/phase12", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "start-default-paper" }),
      });
      const result = await response.json() as { changed?: number; expected?: number; detail?: string };
      setFeedback(result.changed === undefined ? result.detail ?? "Paper watch unavailable."
        : `${result.changed} of ${result.expected} default scopes updated. Status refreshes shortly.`);
    } catch {
      setFeedback("Paper watch unavailable.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="forward-paper" className="evidence-panel" aria-labelledby="phase12-watch-title">
      <h2 id="phase12-watch-title">Forward paper observation</h2>
      <Provenance receipt={index.paper} />
      <p><strong>{watchers.length ? "Running" : "Stopped"}</strong> · {index.paper.n ?? 0} total resolved · {index.paper.open ?? 0} open.</p>
      {watchers.length > 0 && index.watched_paper && <>
        <p className="ai-sub">Pace uses paper positions on active market scopes since their recorded watch start. Pauses count toward wall-clock time.</p>
        <Provenance receipt={index.watched_paper} />
      </>}
      <dl className="phase12-measures">
        <div><dt>Observed resolution rate</dt><dd>{rate && n >= index.minimum ? `${numberLabel(rate)} per day`
          : watchers.length ? `${n} of ${index.minimum} resolved on watched scopes` : "Awaiting resolutions"}</dd></div>
        <div><dt>ETA to 30</dt><dd>{eta(30)}</dd></div><div><dt>ETA to 100</dt><dd>{eta(100)}</dd></div>
      </dl>
      {index.watches.length ? <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Paper watch schedule">
        <table className="ai-table"><thead><tr><th scope="col">Market</th><th scope="col">Interval</th><th scope="col">Status</th>
          <th scope="col">Last processed candle open</th><th scope="col">Next expected observation</th></tr></thead>
          <tbody>{index.watches.map((scope) => <tr key={`${scope.venue}:${scope.symbol}:${scope.timeframe}`}>
            <th scope="row">{scope.symbol}</th><td>{scope.timeframe}</td><td>{scope.enabled ? "Running" : "Stopped"}</td>
            <td>{timeLabel(scope.last_processed_bar)}</td><td>{timeLabel(scope.next_at)}</td>
          </tr>)}</tbody></table>
      </div> : <p className="ai-sub">No watched markets are configured. The default set is Binance BTC/USDT and ETH/USDT on 4h and 1d.</p>}
      <button type="button" className="button mini-btn" onClick={() => void update()} disabled={busy || defaultsRunning}>Start default paper watches</button>
      {feedback && <p role="status">{feedback}</p>}
    </section>
  );
}

function ArchiveGrid({ coverage, freshness }: { coverage: Coverage[]; freshness: Freshness | null | undefined }) {
  const markets = [...new Set(coverage.filter((scope) => ["4h", "1d"].includes(scope.timeframe)).map(marketSymbol))].sort();
  const expected = spanMonths(archiveStart, archiveEnd);
  return (
    <section id="archive" className="evidence-panel" aria-labelledby="phase12-archive-title">
      <h2 id="phase12-archive-title">Archive coverage and candle freshness</h2>
      <p className="ai-sub">Binance verified archive receipts · {archiveStart} to {archiveEnd} UTC, end exclusive · {expected} expected monthly partitions per market and interval.</p>
      <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Archive market and interval grid">
        <table className="ai-table"><thead><tr><th scope="col">Market</th><th scope="col">4h receipts</th><th scope="col">1d receipts</th><th scope="col">Most recent 4h close</th><th scope="col">Most recent 1d close</th></tr></thead>
          <tbody>{markets.map((symbol) => <tr key={symbol}>
            <th scope="row">{symbol}</th>
            {["4h", "1d"].map((tf) => {
              const row = coverage.find((data) => marketSymbol(data) === symbol && data.timeframe === tf);
              return <td key={tf}>{row ? `${row.checksum_verified}/${expected} verified${row.flagged ? ` · ${row.flagged} flagged` : ""}` : "No receipts"}</td>;
            })}
            {["4h", "1d"].map((tf) => {
              const row = freshness?.rows.find((data) => data.symbol === symbol && data.interval === tf);
              const old = row?.last_close == null || !freshness ? null : (freshness.checked_at - row.last_close) / 3_600_000;
              const stale = row?.state === "stale" || (old != null && old >= (tf === "4h" ? 8 : 48));
              return <td key={tf} data-state={stale ? "stale" : undefined}>
                {row?.last_close == null ? "Unavailable" : `${timeLabel(row.last_close)} · ${numberLabel(old, 1)}h old${stale ? " · stale" : ""}`}
              </td>;
            })}
          </tr>)}</tbody></table>
      </div>
      <p className="ai-sub">Verified archive exclusions: four BTCUSDT and ETHUSDT spot hourly partitions in December 2021 and March 2023. The separately imported 4h and 1d series remain in scope.</p>
      <details><summary>Coverage gaps and verification limits</summary>
        <p>The local verified window ends on March 1. March 1–9, 2025 has no verified candles in this store. The archive is missing 61 ETHUSDT USD-M metrics partitions. Aggregate-trade volume reconciliation is outstanding.</p>
        <p>Latest exchange candle check: {timeLabel(freshness?.checked_at)}. </p>
      </details>
    </section>
  );
}

function Pooled({ index, timeframe }: { index: Phase12Index; timeframe: string }) {
  const pool = index.pools[timeframe];
  const saved = index.replays.filter((scope) => scope.timeframe === timeframe).length;
  const expected = new Set(index.coverage.filter((scope) => scope.timeframe === timeframe).map(marketSymbol)).size;
  return (
    <section className="evidence-panel" aria-labelledby="phase12-pool-title">
      <h2 id="phase12-pool-title">Pooled replay · {timeframe}</h2>
      <p className="ai-sub">Exploratory, not tested. Daily realized R is equal-weighted across market scopes. Shared crypto moves, spot and perpetual pairs, and reused calendar blocks limit the effective sample size.</p>
      {pool ? <>
        <Provenance receipt={pool} />
        <p>{pool.markets} market scopes · {pool.calendar_blocks} non-overlapping blocks of {pool.block_days} days. Effective sample size is uncertain.</p>
        <dl className="phase12-measures">{Object.entries(pool.stress).map(([cost, risk]) => <div key={cost}>
          <dt>{cost} cost · annualized Sharpe</dt><dd>{numberLabel(risk.sharpe)} <small>95% CI {intervalLabel(risk.sharpe_95)}</small></dd>
        </div>)}</dl>
      </> : <p>{saved} of {expected} compatible market scopes saved. The pool loads automatically once all matching scopes are available.</p>}
    </section>
  );
}

function TrustProgress({ replay, index }: { replay: ScopeSummary | null; index: Phase12Index }) {
  const primary = replay?.stress["1x"];
  const doubled = replay?.stress["2x"];
  const regimes = primary ? Object.entries(primary.regime_coverage).filter(([regime, n]) => regime !== "unknown" && n > 0).length : null;
  const pool = index.pools[replay?.meta.timeframe ?? ""];
  return (
    <section id="validation" className="evidence-panel" aria-labelledby="phase12-gate-title">
      <h2 id="phase12-gate-title">Evidence requirements and progress</h2>
      <p>These results are exploratory. They do not meet the requirements for independent validation.</p>
      {replay && <Provenance receipt={replay.meta} />}
      <dl className="phase12-measures">
        <div><dt>300 holdout trades</dt><dd>{primary ? `${primary.resolved} replay trades` : "No selected replay"}</dd></div>
        <div><dt>3 assets and 2 regimes</dt><dd>{regimes == null ? "Unavailable" : `1 selected market · ${regimes} classified entry regimes`}</dd></div>
        <div><dt>Positive mean R and lower 95% bound ≥ 0</dt><dd>{numberLabel(primary?.mean_r)}R · lower {numberLabel(primary?.mean_r_95?.[0])}</dd></div>
        <div><dt>Deflated Sharpe probability ≥ 0.95</dt><dd><abbr tabIndex={0} title="Application replay is a fixed-engine diagnostic. It has no registered multi-trial Sharpe distribution for this calculation.">Not computed for application replay</abbr></dd></div>
        <div><dt>Positive mean R at twice cost</dt><dd>{doubled?.mean_r == null ? "Unrecorded" : `${numberLabel(doubled.mean_r)}R at 2x`}</dd></div>
        <div><dt>Positive mean R on two thirds of assets</dt><dd>{pool?.assets != null
          ? `${pool.positive_assets} of ${pool.assets} assets with at least one positive replay scope at this interval`
          : "Awaiting replay scopes with metrics"}</dd></div>
        <div><dt>100 comparable live paper resolutions</dt><dd>Approved comparison unavailable · {index.paper.n ?? 0} total paper resolutions</dd></div>
      </dl>
    </section>
  );
}

function Conclusion() {
  return <section className="evidence-panel phase12-headline" aria-labelledby="evidence-conclusion">
    <header><h2 id="evidence-conclusion">No configuration shows a validated edge</h2></header>
    <p>The archived comparison did not support advancing a configuration. The replay below describes what happened in the saved archive.</p>
  </section>;
}

export function Phase12Evidence() {
  const { data, error, retry } = usePhase12("?view=evidence");
  const selected = useDashboard((state) => state.selected);
  const chart = useDashboard((state) => state.tf);
  const [market, setMarket] = useState("");
  const [interval, setIntervalValue] = useState("");
  const [scope, setScope] = useState<ScopeSummary | null>(null);
  const [paper, setPaper] = useState<ScopeSummary | null>(null);
  const [job, setJob] = useState<{ key: string; state: ReplayJob } | null>(null);
  const [pending, setPending] = useState(false);
  const [scopeError, setScopeError] = useState("");
  useEffect(() => { if (!useDashboard.persist.hasHydrated()) void useDashboard.persist.rehydrate(); }, []);

  const index = data?.index;
  const initialScope = data?.defaultScope ?? null;
  const timeframe = interval || (chart === "1d" ? "1d" : "4h");
  const archiveMarkets = [...new Set((index?.coverage ?? []).filter((row) => row.timeframe === timeframe).map(marketSymbol))].sort();
  const symbol = archiveMarkets.includes(market) ? market
    : selected.venue === "binance" && archiveMarkets.includes(selected.symbol) ? selected.symbol
    : archiveMarkets.includes("BTC/USDT") ? "BTC/USDT" : archiveMarkets[0] ?? "";
  const receipt = index?.replays.find((run) => run.symbol === symbol && run.timeframe === timeframe);
  const paperReceipt = index?.paper_scopes?.find((run) => run.symbol === symbol && run.timeframe === timeframe);
  const paperWatch = index?.watches.find((watch) => watch.symbol === symbol && watch.venue === "binance" && watch.timeframe === timeframe);
  const replayId = receipt?.id;
  const paperId = paperReceipt?.id;
  const key = new URLSearchParams({ venue: "binance", symbol, timeframe }).toString();
  const current = scope?.meta.id === replayId ? scope : initialScope?.meta.id === replayId ? initialScope : null;
  const primary = current?.stress["1x"];
  const currentPaper = paper?.meta.id === paperId ? paper : null;
  const ready = Boolean(data);

  useEffect(() => {
    const anchor = window.location.hash.slice(1);
    if (!ready || !anchor) return;
    const frame = requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [ready]);

  useEffect(() => {
    if (!replayId && !paperId) return;
    const controller = new AbortController();
    if (replayId && replayId !== initialScope?.meta.id) void phase12Json<ScopeSummary>(`?scope=${replayId}&view=summary`, controller.signal).then(setScope, () => {
      if (!controller.signal.aborted) setScopeError("Stored replay statistics could not be read.");
    });
    if (paperId) void phase12Json<ScopeSummary>(`?scope=${paperId}&view=summary`, controller.signal).then(setPaper, () => {});
    return () => controller.abort();
  }, [replayId, paperId, paperReceipt?.updated, initialScope?.meta.id]);

  useEffect(() => {
    if (!symbol || replayId) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const response = await fetch(`/api/evidence/replay?${key}`, { cache: "no-store", signal: controller.signal });
        const payload = await response.json() as ReplayJob;
        if (!controller.signal.aborted) setJob({ key, state: response.ok ? payload : { status: "unavailable", detail: payload.detail } });
      } catch {
        if (!controller.signal.aborted) setJob({ key, state: { status: "unavailable", detail: "The local queue is offline." } });
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 3500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [key, replayId, symbol]);

  async function runReplay() {
    setPending(true);
    try {
      const response = await fetch("/api/evidence/replay", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venue: "binance", symbol, timeframe }),
      });
      const next = await response.json() as ReplayJob;
      setJob({ key, state: response.ok ? next : { status: "failed", detail: next.detail } });
    } catch {
      setJob({ key, state: { status: "unavailable", detail: "The local queue is offline." } });
    } finally {
      setPending(false);
    }
  }

  const progress = job?.key === key ? job.state : null;
  const recent = data?.batch?.jobs.filter((item) => item.timeframe === timeframe && ["done", "reused"].includes(item.status) && item.seconds) ?? [];
  const estimate = recent.length ? Math.round(recent.reduce((sum, item) => sum + (item.seconds ?? 0), 0) / recent.length) : timeframe === "4h" ? 90 : 12;
  if (!index) return <>
    <Conclusion />
    {data?.benchmarks && <BenchmarkHeadline benchmarks={data.benchmarks} />}
    <section className="evidence-panel" id="validation" aria-labelledby="public-validation-title">
      <h2 id="public-validation-title">Validation status</h2>
      <p>The app does not use the final test archive. See <a href="/methodology">how the evidence is evaluated</a>.</p>
    </section>
    {data?.source === "published" ? <p className="evidence-panel" id="market-evidence">
      <a href="/collection">View historical results by market and timeframe</a>. Private paper records are unavailable on this site.
    </p> : <p className="evidence-panel" id="market-evidence" role="status">{error ?? (data
      ? "The statistics worker has not published replay and paper evidence yet." : "Loading precomputed evidence…")} {error ? <button className="button mini-btn" onClick={retry}>Retry</button> : data ? <a href="/status">Check statistics status</a> : null}</p>}
    {data && data.source !== "published" && <div id="archive"><ArchiveInventory /></div>}
  </>;
  return (
    <>
      <Conclusion />
      <ReplayMeaning index={index} selected={receipt} />
      <BenchmarkHeadline benchmarks={data?.benchmarks ?? index.benchmarks} />
      <section id="market-evidence" className="evidence-panel" aria-labelledby="phase12-market-title">
        <h2 id="phase12-market-title">Market evidence</h2>
        <div className="phase12-filters">
          <label>Archive market{" "}<select value={symbol} onChange={(event) => setMarket(event.target.value)}>{archiveMarkets.map((name) => <option key={name}>{name}</option>)}</select></label>
          <label>Evidence interval{" "}<select value={timeframe} onChange={(event) => setIntervalValue(event.target.value)}><option>4h</option><option>1d</option></select></label>
        </div>
        <div className="phase12-split">
          <section aria-label="Stored replay">
            <h3>Recorded historical replay</h3>
            {receipt ? <Provenance receipt={receipt} /> : <p>No full-window replay is saved for this market and interval.</p>}
            {current && primary ? <>
              <SeriesSummary series={primary} showEquity={false} />
              <h4>Cost sensitivity · 10 bp fee and 2 bp slippage per side at 1x</h4>
              <dl className="phase12-measures">{Object.entries(current.stress).map(([multiple, series]) => <div key={multiple}>
                <dt>{multiple} · n={series.resolved}</dt><dd>{series.resolved < index.minimum
                  ? `${series.resolved} of ${index.minimum} resolved`
                  : `${numberLabel(series.mean_r)}R mean (95% CI ${intervalLabel(series.mean_r_95)})`}</dd>
              </div>)}</dl>
              <p className="ai-sub">Perpetual funding is omitted in this descriptive replay.</p>
              <h4>Entry regimes · exploratory, not tested</h4>
              <p>{Object.entries(primary.regime_coverage).map(([regime, n]) => `${regime} ${n}`).join(" · ")}</p>
            </> : receipt ? <p role="status">{scopeError || "Loading saved replay statistics…"}</p> :
              <div><p className="ai-sub">Estimated run time about {estimate}s. The worker verifies the gated archive before invoking the fixed engine.</p>
                <button type="button" className="button mini-btn" disabled={!symbol || pending || ["running", "busy"].includes(progress?.status ?? "")} onClick={() => void runReplay()}>Run replay</button>
                {progress?.total ? <progress max={progress.total} value={progress.completed ?? 0} aria-label="Replay decisions checkpointed" /> : null}
                {progress?.detail || progress?.status === "running" ? <p role="status">{progress.detail ?? "Replay in progress."}</p> : null}
              </div>}
          </section>
          <section aria-label="Matching forward paper observations">
            <h3>Forward paper for this market and interval</h3>
            <p><strong>{paperWatch?.enabled ? "Watch running" : paperWatch ? "Watch stopped" : "Watch not configured"}</strong></p>
            {paperWatch && <p className="ai-sub">Last processed candle open {timeLabel(paperWatch.last_processed_bar)}.</p>}
            {paperReceipt ? <Provenance receipt={paperReceipt} /> : <p>Recorded paper positions and resolved outcomes will appear here as this watch observes new closed candles. <a href="#forward-paper">View the paper watches</a>.</p>}
            {currentPaper?.stress["1x"] ? <SeriesSummary series={currentPaper.stress["1x"]} /> : null}
          </section>
        </div>
      </section>
      {current && <CostDrag scope={current} pools={index.pools} />}
      <ReplayHeatmap replays={index.replays} minimum={index.minimum} />
      {data?.batch ? <BatchProgress batch={data.batch} /> : null}
      <Pooled index={index} timeframe={timeframe} />
      <PaperWatchStatus index={index} />
      <TrustProgress replay={current} index={index} />
      <ArchiveGrid coverage={index.coverage} freshness={data?.freshness} />
    </>
  );
}
