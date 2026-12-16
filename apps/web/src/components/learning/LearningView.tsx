"use client";

import { TierCounts } from "./TierCounts";
import { Adaptive } from "./Adaptive";
import { Autonomous } from "./Autonomous";
import { useEffect, useState } from "react";
import { EdgeStatusLabel } from "@/components/EdgeStatus";
import { LearningOutcome } from "@/components/dashboard/LearningOutcome";

type Dossier = { id: string; stream: string; created_at: number; sha256: string; resolved: boolean; has_plan: boolean; symbol: string; timeframe: string; setup: string; coverage: string };
type Counts = { stream: string; dossiers: number; outcomes: number; reviews: number };
type Overview = { counts: Counts[]; recent: Dossier[] };
type Cause = { count: number; rate: number; wilson_95: number[] };
type Attribution = { stream: string; symbol: string; timeframe: string; setup: string; regime: string | null; fingerprint: string; n: number; minimum: number; causes?: Record<string, Cause> };
type Metric = { mean: number; block_95: number[] };
type Trial = { id: string; status: string; manifest: { stream: string; symbol: string; timeframe: string; engine_fingerprint: string; validation_end: number }; result?: {
  status: string; sizes?: Record<string, number>; minimum_per_fold?: number;
  validation?: { n: number; occupied_days: number; bins: { band: number; n: number; observed?: number; mean_prediction?: number; wilson_95?: number[] }[]; brier?: Metric; baseline_brier?: Metric; log_loss?: Metric; baseline_log_loss?: Metric };
} };
type ShadowSummary = { status: string; stats?: { n: number; delta_95?: number[]; mean_delta?: number;
  assets: Record<string, { seen: number; resolved: number; n: number; champion_acted: number; challenger_acted: number }> };
  operations?: { symbol: string; state: string; champion_plan: boolean; challenger_plan: boolean; reason: string | null }[]; gates?: Record<string, boolean>;
  drift?: { status: string; n: number; needed: number; feed_failures: number; missing_funding: number;
    net_r?: { status: string }; calibration?: { status: string }; features?: Record<string, { status: string }> };
  promotion?: { candidate: string; activated_at: number } | null;
  events?: { id: string; at: number; kind: string }[];
};
type ReviewSummary = { report: { week_ended_at: number; completed_loss_reviews: number; groups: Attribution[] } | null;
  provider_review?: { mode: string; reason?: string; review?: { observations: string[]; cited_facts: Record<string, unknown>;
    hypotheses: { mechanism: string; support: string[]; contradict: string[]; measure: string }[] } } | null;
  registered_hypotheses?: { id: string; body: { hypothesis: { mechanism: string }; status: string } }[];
};
type PaperCycle = { study_id: string | null; close_at: number; deadline_at: number; next_close_at: number;
  followed?: { study: string; close_at: number; status: string; completed_at: number | null }[];
  markets: { symbol: string; state: string; captured_at: number | null; on_time: boolean | null;
    earliest_settlement_at: number | null; settled_at: number | null }[] };
type CalibrationWatch = { symbol: string; next_check_at: number; body: { status: string;
  counts: Record<string, number>; waiting_for?: string; minimum_per_fold: number; trial_id?: string } };
type QuantResearch = {
  coverage: { symbol: string; archives: number; first: number; last: number; candles: Record<string, number>;
    missing_minutes: number; unavailable_periods: string[] }[];
  forecasts: { symbol: string; timeframe: string; status: string; bars: number; lower_error: string[];
    har_rv?: { mae?: number; previous_day_mae?: number } }[];
  report: string | null;
};

const FORECAST_NAMES: Record<string, string> = { ridge: "Ridge", arima: "ARIMA", kalman: "Kalman", gbdt: "Gradient boosting",
  hmm: "HMM", pca_factor: "PCA", var: "VAR" };

const labels = (value: string) => value.replaceAll("_", " ");
const number = (value: number) => value.toLocaleString();
const percentage = (value: number) => `${(100 * value).toFixed(1)}%`;

function useLearning<T>(path: string, pollMs = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const response = await fetch(`/api/v1/learning/${path}`, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error();
        const value = await response.json() as T;
        if (!controller.signal.aborted) {
          setData(value);
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (pollMs && !controller.signal.aborted) timer = setTimeout(() => void read(), pollMs);
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, pollMs]);
  return { data, error };
}

export function LearningView() {
  const overview = useLearning<Overview>("overview");
  const groups = useLearning<{ groups: Attribution[] }>("attribution");
  const trials = useLearning<{ n: number; trials: Trial[]; watch?: CalibrationWatch[] }>("trials", 60_000);
  const weekly = useLearning<ReviewSummary>("weekly");
  const shadow = useLearning<ShadowSummary>("shadow");
  const quant = useLearning<{ studies: { study: string; timeframe: string; symbol: string; captured: number;
    settled: number; missed: number; last_close: number; paper_trades: number; fold_counts?: number[];
    earliest_pending_settlement?: number; trial: {
      status: string; id: string; counts: number[]; validation: { net_r?: number[]; stress_r?: number[];
        pairs?: number; point_brier: number; base_brier: number } | null } | null }[] }>("quant", 30_000);
  const [selected, setSelected] = useState<string | null>(null);
  const record = overview.data?.recent.find(row => row.id === selected);
  return <>
    <EdgeStatusLabel status="Unvalidated" />
    <Adaptive />
    <Autonomous />
    <section className="evidence-panel">
      <h2>Quantitative paper studies</h2>
      <TierCounts/>
      <p>Each market and timeframe has its own comparison. Trades expire after 48 candles.</p>
      {quant.error ? <p role="status">Paper studies are temporarily unavailable.</p> : null}
      {quant.data?.studies.length ? <dl className="phase12-measures">
        {quant.data.studies.map(row => <div key={`${row.study}/${row.symbol}`}>
          <dt>{row.symbol} · {row.timeframe}</dt>
          <dd>{number(row.captured)} captured · {number(row.settled)} settled · {number(row.paper_trades ?? 0)} challenger trades · {number(row.missed)} late or missed</dd>
          <dd>{row.trial ? `${labels(row.trial.status)} · ${row.trial.id.slice(0, 12)} · ${row.trial.counts.join(" / ")} per fold` :
            `Collecting evidence · Fit ${row.fold_counts?.[0] ?? 0}/30 · Calibration ${row.fold_counts?.[1] ?? 0}/60 · Validation ${row.fold_counts?.[2] ?? 0}/30`}</dd>
          {row.earliest_pending_settlement ? <dd>Earliest pending settlement {new Date(row.earliest_pending_settlement).toLocaleString()}</dd> : null}
          {row.trial?.validation ? <dd>Validation · Brier {row.trial.validation.point_brier.toFixed(3)} · Base rate {row.trial.validation.base_brier.toFixed(3)}
            {row.trial.validation.net_r ? ` · ${row.trial.validation.pairs} comparable pairs · ${row.trial.validation.net_r[1]?.toFixed(2)} mean net R for challenger` : ""}
          </dd> : null}
        </div>)}
      </dl> : <p>Waiting for the next exchange closes.</p>}
    </section>
    <ResearchCoverage />
    <section className="evidence-panel">
      <h2>Analysis dossiers</h2>
      {overview.error ? <p role="status">The dossier store is temporarily unavailable.</p> : !overview.data ? <p role="status">Loading counts…</p> : <>
        <dl className="phase12-measures">
          {["live", "paper", "replay"].map(stream => {
            const counts = overview.data?.counts.find(row => row.stream === stream);
            return <div key={stream}><dt>{stream}</dt><dd>{number(counts?.dossiers ?? 0)} dossiers · {number(counts?.outcomes ?? 0)} resolved · {number(counts?.reviews ?? 0)} post-mortems</dd></div>;
          })}
        </dl>
        {overview.data.recent.length ? <>
          <label className="learning-picker">Recent analysis <select value={selected ?? ""} onChange={event => setSelected(event.target.value || null)}>
            <option value="">Select an analysis</option>
            {overview.data.recent.map(row => <option key={row.id} value={row.id}>{row.symbol} · {row.timeframe} · {row.stream} · {new Date(row.created_at).toLocaleString()}</option>)}
          </select></label>
          {record && <>
            <p>{labels(record.coverage)} · {labels(record.setup ?? "unknown")} · <a href={`/api/v1/learning/verdicts/${encodeURIComponent(record.id)}?export=json`} download>Download dossier</a></p>
            {record.resolved || (record.has_plan && record.stream !== "replay") ?
              <LearningOutcome key={record.id} id={record.id} timeframe={record.timeframe} money={number} poll={record.stream !== "replay"} /> :
              <p>{record.has_plan ? "This replay decision has no resolved simulation outcome." : "This analysis produced no trade plan."}</p>}
          </>}
        </> : <p>Analyze an active market to record the first dossier.</p>}
      </>}
    </section>
    <section className="evidence-panel">
      <h2>Paper champion and challenger</h2>
      <CycleTracker />
      {shadow.error ? <p role="status">Paper evidence is temporarily unavailable.</p> : !shadow.data ?
        <p role="status">Loading paper evidence…</p> : <ShadowEvidence summary={shadow.data} />}
    </section>
    <section className="evidence-panel">
      <h2>Loss attribution</h2>
      {groups.error ? <p role="status">Attribution is temporarily unavailable.</p> : !groups.data ? <p role="status">Loading attribution…</p> : groups.data.groups.length ?
        groups.data.groups.map(group => <details key={[group.symbol, group.stream, group.timeframe, group.setup, group.regime, group.fingerprint].join("/")}>
          <summary>{group.symbol} · {group.timeframe} · {group.stream} · {labels(group.setup ?? "unknown")} · {group.regime ?? "regime unavailable"} · {group.n} independent losses</summary>
          {group.causes ? <ul>{Object.entries(group.causes).map(([key, value]) => <li key={key}>
            {labels(key)} · {value.count} of {group.n} · {percentage(value.rate)} · 95% Wilson interval {value.wilson_95.map(percentage).join(" to ")}
          </li>)}</ul> : <p>{group.n} of {group.minimum} independent losses needed to show rates.</p>}
        </details>) : <p>0 eligible loss groups. Rates appear after 30 independent reviewed losses in a group.</p>}
    </section>
    <section className="evidence-panel">
      <h2>Offline calibration</h2>
      {!!trials.data?.watch?.length && <dl className="phase12-measures">
        {trials.data.watch.map(({symbol, body}) => <div key={symbol}><dt>{symbol}</dt>
          <dd>{body.waiting_for ? `${body.counts[body.waiting_for] ?? 0} of ${body.minimum_per_fold} eligible ${body.waiting_for} outcomes` : labels(body.status)}</dd>
        </div>)}
      </dl>}
      {trials.error ? <p role="status">The trial registry is temporarily unavailable.</p> : !trials.data ? <p role="status">Loading trials…</p> : trials.data.n ?
        trials.data.trials.map(trial => <TrialSummary key={trial.id} trial={trial} />) :
        <p>0 registered trials. Each trial needs at least 30 eligible outcomes in each of its fit, calibration, and validation periods.</p>}
    </section>
    <section className="evidence-panel">
      <h2>Weekly post-trade review</h2>
      {weekly.error ? <p role="status">The weekly review is temporarily unavailable.</p> : !weekly.data ? <p role="status">Loading weekly review…</p> : weekly.data.report ?
        <p>{weekly.data.report.completed_loss_reviews} completed loss reviews in the UTC week ending {new Date(weekly.data.report.week_ended_at).toLocaleDateString(undefined, { timeZone: "UTC" })}. {weekly.data.report.groups.filter(group => group.causes).length} groups reached the minimum sample for reporting rates.</p> :
        <p>The worker has yet to publish a review for the last completed UTC week.</p>}
      {weekly.data && <ReviewDetails summary={weekly.data} />}
    </section>
  </>;
}

function ResearchCoverage() {
  const research = useLearning<QuantResearch>("quant/research", 60_000);
  const utcDay = (value: number) => new Date(value).toISOString().slice(0, 10);
  return <section className="evidence-panel">
    <h2>Archive coverage and offline forecasts</h2>
    {research.error ? <p role="status">Research reports are temporarily unavailable.</p> : !research.data ?
      <p role="status">Loading research reports…</p> : <>
      {research.data.coverage.length ? research.data.coverage.map(market => <details key={market.symbol}>
        <summary>{market.symbol} · {number(market.candles["1m"] ?? 0)} verified one-minute candles</summary>
        <p>{utcDay(market.first)} to {utcDay(market.last)} UTC · {market.archives} checksum-verified archives · {number(market.missing_minutes)} missing minutes within those archives</p>
        {market.unavailable_periods.length ? <p>Unavailable archive periods {market.unavailable_periods.join(", ")}</p> : null}
        <dl className="phase12-measures">{Object.entries(market.candles).map(([timeframe, count]) =>
          <div key={timeframe}><dt>{timeframe}</dt><dd>{number(count)} complete candles</dd></div>)}</dl>
      </details>) : <p>Archive receipts become available after the local import.</p>}
      {research.data.report ? <details>
        <summary>Forecast report {research.data.report.slice(0, 12)}</summary>
        <dl className="phase12-measures">{research.data.forecasts.map(row => <div key={`${row.symbol}/${row.timeframe}`}>
          <dt>{row.symbol} · {row.timeframe}</dt>
          <dd>{number(row.bars)} contiguous candles · {row.status === "offline_only" ?
            row.lower_error.length ? `Lower return forecast error than zero-return baseline for ${row.lower_error.map(model => FORECAST_NAMES[model]).join(", ")}` :
              "Zero-return baseline had the lowest return forecast error" : "Insufficient contiguous history"}</dd>
          {row.har_rv?.mae !== undefined && row.har_rv.previous_day_mae !== undefined ? <dd>HAR-RV error {row.har_rv.mae.toFixed(2)} · Prior-day baseline {row.har_rv.previous_day_mae.toFixed(2)}</dd> : null}
        </div>)}</dl>
      </details> : null}
    </>}
  </section>;
}

function CycleTracker() {
  const [tracked, setTracked] = useState<{ close: number; study: string | null } | null>(null);
  const query = tracked ? `?close_at=${tracked.close}${tracked.study ? `&study_id=${tracked.study}` : ""}` : "";
  const cycle = useLearning<PaperCycle>(`shadow/cycle${query}`, 30_000);
  if (cycle.error) return <p role="status">Capture status is temporarily unavailable.</p>;
  const current = cycle.data;
  if (!current) return <p>Checking the paper capture schedule…</p>;
  const date = (time: number) => new Date(time).toLocaleString();
  const activeWatch = current.followed?.find(watch => !watch.completed_at);
  return <div>
    <h3>{tracked ? "Tracked capture" : "Latest candle close"}</h3>
    <p>{date(current.close_at)} · Admission deadline {date(current.deadline_at)}</p>
    <ul>{current.markets.map(market => <li key={market.symbol}>
      <strong>{market.symbol}</strong> · {labels(market.state)}
      {market.on_time !== null && ` · ${market.on_time ? "On time" : "Late capture"}`}
      {market.earliest_settlement_at && !market.settled_at && ` · Settlement from ${date(market.earliest_settlement_at)}`}
    </li>)}</ul>
    {tracked
      ? <button type="button" className="button mini-btn" onClick={() => setTracked(null)}>Show latest close</button>
      : <button type="button" className="button mini-btn" onClick={() => setTracked({ close: current.next_close_at, study: current.study_id })}>Track next close {date(current.next_close_at)}</button>}
    {activeWatch && <p>Worker monitoring {date(activeWatch.close_at)} · {labels(activeWatch.status)}{" "}
      <button type="button" className="mini-btn" onClick={() => setTracked({ close: activeWatch.close_at, study: activeWatch.study })}>View monitored cycle</button>
    </p>}
  </div>;
}

function ShadowEvidence({ summary }: { summary: ShadowSummary }) {
  const { stats, drift } = summary;
  if (!stats) return <p>Waiting for the first paper observation cycle.</p>;
  return <>
    <p>Four-hour candles · paper execution · {stats.n} independent paired outcomes</p>
    <dl className="phase12-measures">{Object.entries(stats.assets).map(([asset, row]) => {
      const latest = summary.operations?.find(item => item.symbol === asset);
      return <div key={asset}>
      <dt>{asset}</dt><dd>{row.seen} observations · {row.resolved} resolved · {row.n} eligible pairs · {row.champion_acted} champion trades · {row.challenger_acted} challenger trades</dd>
      <dd>{labels(latest?.state ?? "waiting")}
        {latest && ["on_time", "late"].includes(latest.state) && ` · Champion ${latest.champion_plan ? "planned" : "abstained"} · Challenger ${latest.challenger_plan ? "planned" : "abstained"}${latest.reason ? ` (${labels(latest.reason)})` : ""}`}</dd>
    </div>;
    })}</dl>
    {stats.delta_95 && <p>Challenger minus champion {stats.mean_delta?.toFixed(3)}R per opportunity · 95% block interval {stats.delta_95.map(value => value.toFixed(3)).join(" to ")}R</p>}
    <h3>Drift and data quality</h3>
    {drift && <><p>{labels(drift.status)} · {drift.n} of {drift.needed} challenger outcomes for drift monitoring · {drift.feed_failures} feed gaps or failures · {drift.missing_funding} unresolved funding observations</p>
      {drift.net_r && <p>Net R {labels(drift.net_r.status)} · Calibration {labels(drift.calibration?.status ?? "collecting")}</p>}
      {drift.features && <ul>{Object.entries(drift.features).map(([name, value]) => <li key={name}>{labels(name)} · {labels(value.status)}</li>)}</ul>}
    </>}
    <h3>Paper promotion</h3>
    <p>{summary.promotion ? `Promoted locally on ${new Date(summary.promotion.activated_at).toLocaleString()}` : "Current paper champion active"}</p>
    {summary.gates && <ul>{Object.entries(summary.gates).map(([gate, pass]) => <li key={gate}>{labels(gate)} · {pass ? "met" : "pending"}</li>)}</ul>}
    {!!summary.events?.length && <details><summary>Research events</summary><ul>{summary.events.map(event =>
      <li key={event.id}>{labels(event.kind)} · {new Date(event.at).toLocaleString()}</li>)}</ul></details>}
  </>;
}

function ReviewDetails({ summary }: { summary: ReviewSummary }) {
  const result = summary.provider_review;
  const [registered, setRegistered] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function register(index: number, form: HTMLFormElement) {
    if (!summary.report || saving) return;
    const fields = new FormData(form);
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/learning/hypotheses", {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ week_ended: summary.report.week_ended_at, proposal_index: index,
          rationale: fields.get("rationale"), experiment_protocol_sha256: fields.get("protocol") }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "This proposal and protocol are already registered." : "The hypothesis could not be registered.");
      setRegistered(previous => [...previous, index]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The hypothesis could not be registered.");
    } finally {
      setSaving(false);
    }
  }
  return <>
    <p>{result?.mode === "provider" ? "Evidence-checked provider review" : `Deterministic local review${result?.reason ? ` · ${labels(result.reason)}` : ""}`}</p>
    {result?.review && <>
      <h3>Hypothesis inbox</h3>
      {error && <p role="alert">{error}</p>}
      {result.review.hypotheses.length ? <ol>{result.review.hypotheses.map((item, index) => <li key={`${item.mechanism}-${index}`}>
        {labels(item.mechanism)} · measure {labels(item.measure)}. Supporting evidence {item.support.join(", ")}. Contradicting evidence {item.contradict.join(", ")}.
        {registered.includes(index) ? <p role="status">Preregistered locally.</p> : <details>
          <summary>Preregister experiment</summary>
          <form className="ai-form" onSubmit={event => { event.preventDefault(); void register(index, event.currentTarget); }}>
            <label>Written rationale <textarea name="rationale" minLength={24} maxLength={1200} required /></label>
            <label>Experiment protocol SHA-256 <input name="protocol" pattern="[0-9a-f]{64}" spellCheck={false} required /></label>
            <button type="submit" className="button" disabled={saving}>Register experiment</button>
          </form>
        </details>}
      </li>)}</ol> : <p>The review proposed no hypotheses.</p>}
      <details><summary>Cited evidence</summary><ul>{Object.entries(result.review.cited_facts).map(([key, value]) =>
        <li key={key}><details><summary>{labels(key)}</summary><p className="phase12-cell-line">{JSON.stringify(value)}</p></details></li>)}</ul></details>
    </>}
    {!!summary.registered_hypotheses?.length && <ul>{summary.registered_hypotheses.map(item => <li key={item.id}>
      {labels(item.body.hypothesis.mechanism)} · {item.body.status}
    </li>)}</ul>}
  </>;
}

function TrialSummary({ trial }: { trial: Trial }) {
  const validation = trial.result?.validation;
  return <details>
    <summary>{trial.manifest.symbol} · {trial.manifest.timeframe} · {trial.manifest.stream} · {labels(trial.result?.status ?? trial.status)}</summary>
    <p>Engine {trial.manifest.engine_fingerprint} · Validation ended {new Date(trial.manifest.validation_end).toLocaleDateString()}</p>
    {trial.result?.sizes && <dl className="phase12-measures">{Object.entries(trial.result.sizes).map(([name, n]) =>
      <div key={name}><dt>{name}</dt><dd>{n} outcomes</dd></div>)}</dl>}
    {validation && <>
      <p>{validation.n} outcomes across {validation.occupied_days} occupied days</p>
      <ul>{Object.entries({ "Candidate Brier score": validation.brier, "Baseline Brier score": validation.baseline_brier,
        "Candidate log loss": validation.log_loss, "Baseline log loss": validation.baseline_log_loss }).map(([name, metric]) => metric &&
        <li key={name}>{name} {metric.mean.toFixed(3)} · 95% block interval {metric.block_95.map(x => x.toFixed(3)).join(" to ")}</li>)}</ul>
      <ul>{validation.bins.map(bin => <li key={bin.band}>
        {bin.band * 20}–{(bin.band + 1) * 20}% prediction band · {bin.n} outcomes
        {bin.mean_prediction !== undefined && bin.observed !== undefined && <>
          {` · mean prediction ${percentage(bin.mean_prediction)} · observed ${percentage(bin.observed)} · 95% Wilson interval ${bin.wilson_95?.map(percentage).join(" to ")}`}
          <meter min={0} max={1} value={bin.observed} aria-label="Observed target rate" />
        </>}
      </li>)}</ul>
    </>}
  </details>;
}
