"use client";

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

const labels = (value: string) => value.replaceAll("_", " ");
const number = (value: number) => value.toLocaleString();
const percentage = (value: number) => `${(100 * value).toFixed(1)}%`;

function useLearning<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/v1/learning/${path}`, { cache: "no-store", signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(); return response.json() as Promise<T>; })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [path]);
  return { data, error };
}

export function LearningView() {
  const overview = useLearning<Overview>("overview");
  const groups = useLearning<{ groups: Attribution[] }>("attribution");
  const trials = useLearning<{ n: number; trials: Trial[] }>("trials");
  const weekly = useLearning<{ report: { week_ended_at: number; completed_loss_reviews: number; groups: Attribution[] } | null }>("weekly");
  const [selected, setSelected] = useState<string | null>(null);
  const record = overview.data?.recent.find(row => row.id === selected);
  return <>
    <EdgeStatusLabel status="Unvalidated" />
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
            <p>{labels(record.coverage)} · {labels(record.setup ?? "unknown")} · <a href={`/api/v1/learning/verdicts/${encodeURIComponent(record.id)}`} download>Download dossier</a></p>
            {record.resolved || (record.has_plan && record.stream !== "replay") ?
              <LearningOutcome key={record.id} id={record.id} timeframe={record.timeframe} money={number} poll={record.stream !== "replay"} /> :
              <p>{record.has_plan ? "This replay decision has no resolved simulation outcome." : "This analysis produced no trade plan."}</p>}
          </>}
        </> : <p>Analyze an active market to record the first dossier.</p>}
      </>}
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
      {trials.error ? <p role="status">The trial registry is temporarily unavailable.</p> : !trials.data ? <p role="status">Loading trials…</p> : trials.data.n ?
        trials.data.trials.map(trial => <TrialSummary key={trial.id} trial={trial} />) :
        <p>0 registered trials. Each trial needs at least 30 eligible outcomes in each of its fit, calibration, and validation periods.</p>}
    </section>
    <section className="evidence-panel">
      <h2>Weekly post-trade review</h2>
      {weekly.error ? <p role="status">The weekly review is temporarily unavailable.</p> : !weekly.data ? <p role="status">Loading weekly review…</p> : weekly.data.report ?
        <p>{weekly.data.report.completed_loss_reviews} completed loss reviews in the UTC week ending {new Date(weekly.data.report.week_ended_at).toLocaleDateString(undefined, { timeZone: "UTC" })}. {weekly.data.report.groups.filter(group => group.causes).length} groups reached the minimum sample for reporting rates.</p> :
        <p>The worker has yet to publish a review for the last completed UTC week.</p>}
    </section>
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
