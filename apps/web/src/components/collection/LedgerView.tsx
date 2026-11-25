"use client";

import { edgeStatus, PAPER_ONLY, type EdgeStatus } from "@/components/EdgeStatus";
import { PaperForward } from "./PaperForward";
import { useCallback, useEffect, useState } from "react";

interface Row {
  verdict_id: string;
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

const OUTCOME: Record<string, string> = { tp: "target hit", sl: "stop hit", invalidated: "invalidated", expired: "expired" };
const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

function BucketCell({ b }: { b: Bucket }) {
  if (b.status !== "ok") return <>insufficient data ({b.n} of {b.needed ?? 30} resolved)</>;
  if (b.mean_r === undefined) return <>n={b.n}</>;
  return (
    <>
      {pct(b.win_rate ?? 0)} won (95% range {pct(b.win_rate_ci?.[0] ?? 0)} to {pct(b.win_rate_ci?.[1] ?? 0)}), mean {(b.mean_r ?? 0).toFixed(2)}R, n={b.n}
    </>
  );
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/api/v1/ledger${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** The verdict ledger: every verdict's plan, how it ended, calibration by confidence, and the model comparison. */
export function LedgerView() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cal, setCal] = useState<Calibration | null>(null);
  const [cmp, setCmp] = useState<Compare[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [by, setBy] = useState("setup");
  const [groups, setGroups] = useState<Record<string, Bucket> | null>(null);
  useEffect(() => {
    let stop = false;
    get<{ groups: Record<string, Bucket> }>(`/breakdown?by=${by}`)
      .then((j) => !stop && setGroups(j.groups))
      .catch(() => !stop && setGroups({}));
    return () => {
      stop = true;
    };
  }, [by, rows]);

  const load = useCallback(async () => {
    try {
      const [r, c, m] = await Promise.all([get<{ rows: Row[] }>("?limit=100"), get<Calibration>("/calibration"), get<{ rows: Compare[] }>("/comparison")]);
      setRows(r.rows);
      setCal(c);
      setCmp(m.rows);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the ledger.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load
    void load();
  }, [load]);

  const check = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/ledger/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const j = (await res.json()) as { checked: number; resolved: number; errors: number };
      setNote(`Checked ${j.checked} open verdict${j.checked === 1 ? "" : "s"}: ${j.resolved} resolved, ${j.errors} could not be checked.`);
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="vd-error">Could not load the ledger ({error}).</p>;
  if (!rows || !cal || !cmp) return <p className="ai-sub loading-block">Loading…</p>;
  return (
    <div className="ai">
      <p className="ai-sub">
        Each verdict with a trade plan is followed by the bars that close after it. It ends at the target (first target), the stop, a close beyond the Elliott Wave invalidation level, or
        after {rows[0]?.horizon_bars ?? 48} bars (expired). When a stop and a target share one bar, the stop is assumed and the row is marked ambiguous. R is profit divided by the risk to the stop.
        Open verdicts are checked every five minutes.
      </p>
      <div className="ai-actions">
        <button type="button" className="ai-btn" onClick={() => void check()} disabled={busy}>
          {busy ? "Checking…" : "Check open verdicts now"}
        </button>
        {note ? <span className="ai-sub" role="status">{note}</span> : null}
      </div>

      <PaperForward refresh={rows} />

      <section className="ai-block" aria-labelledby="cal-title">
        <h2 id="cal-title">Calibration by confidence</h2>
        <p className="ai-sub">
          Rates are shown only after {cal.min_samples} resolved verdicts in a group. Before that the group says &ldquo;insufficient data&rdquo;. {cal.resolved} resolved, {cal.open} still open.
        </p>
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Calibration by confidence">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Confidence (by rule)</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {(["high", "medium", "low"] as const).map((k) => (
                <tr key={k}>
                  <th scope="row">{k}</th>
                  <td>
                    <BucketCell b={cal.buckets[k]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="vd-flag" role="note" data-open={cal.strong_gate.open}>
          <strong>Strong is {cal.strong_gate.open ? "unlocked" : "locked"}.</strong> {cal.strong_gate.reason}. A verdict is only called Strong when its rule-based confidence is high and this gate is open.
        </p>
      </section>

      <section className="ai-block" aria-labelledby="curve-title">
        <h2 id="curve-title">Calibration curve</h2>
        <p className="ai-sub">
          Win rate by confidence score band. The score is a relative weight, so this shows whether higher scores win more often; it does not claim that a score of 70 wins 70% of the time.
          Bands with fewer than {cal.min_samples} resolved verdicts say &ldquo;insufficient data&rdquo;.
        </p>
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

      <section className="ai-block" aria-labelledby="bd-title">
        <h2 id="bd-title">Breakdown of live verdicts</h2>
        <label className="ai-sub">
          Group by{" "}
          <select value={by} onChange={(e) => setBy(e.target.value)}>
            <option value="asset">asset</option>
            <option value="timeframe">timeframe</option>
            <option value="setup">setup type</option>
            <option value="pattern">chart pattern</option>
            <option value="wave_type">wave type</option>
            <option value="provider">provider and model</option>
            <option value="band">confidence band</option>
            <option value="side">side</option>
          </select>
        </label>
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Breakdown of live verdicts">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Group</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {groups && Object.keys(groups).length === 0 ? (
                <tr>
                  <td colSpan={2}>No resolved verdicts yet.</td>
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
        <p className="ai-sub">Replayed history is kept apart from these live results: see Backtest &gt; Replay the analyst.</p>
      </section>

      <section className="ai-block" aria-labelledby="cmp-title">
        <h2 id="cmp-title">Provider and model comparison</h2>
        <p className="ai-sub">Outcomes come from the ledger. Reliability counts every call each model received, including calls whose answer was rejected by the validator.</p>
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Provider and model comparison">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Provider · model</th>
                <th scope="col">Verdicts</th>
                <th scope="col">Calls (failed)</th>
                <th scope="col">Rejected by validator</th>
                <th scope="col">Mean time</th>
                <th scope="col">Outcomes</th>
              </tr>
            </thead>
            <tbody>
              {cmp.length === 0 ? (
                <tr>
                  <td colSpan={6}>No verdicts yet.</td>
                </tr>
              ) : null}
              {cmp.map((c) => (
                <tr key={`${c.provider}|${c.model}`}>
                  <th scope="row">{c.model ? `${c.provider} · ${c.model}` : c.provider}</th>
                  <td>
                    {c.verdicts} ({c.with_plan} with a plan)
                  </td>
                  <td>
                    {c.calls} ({c.call_failures})
                  </td>
                  <td>{c.validation_failures}</td>
                  <td>{c.mean_ms === null ? "n/a" : `${c.mean_ms} ms`}</td>
                  <td>
                    <BucketCell b={c.outcomes} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ai-block" aria-labelledby="rows-title">
        <h2 id="rows-title">Verdicts</h2>
        {rows.length === 0 ? <p className="ai-empty">No verdicts yet. Press Analyze on the dashboard.</p> : null}
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Verdict ledger">
          <table className="ai-table" hidden={rows.length === 0}>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Market</th>
                <th scope="col">Verdict</th>
                <th scope="col">Edge status</th>
                <th scope="col">Plan</th>
                <th scope="col">Outcome</th>
                <th scope="col">R</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.verdict_id}>
                  <td>{when(r.created_at)}</td>
                  <th scope="row">
                    {r.symbol} · {r.timeframe}
                  </th>
                  <td>
                    {r.bias.replace("_", " ")}, {r.confidence} · {r.source === "model" && r.provider_label ? `${r.provider_label} · ${r.model}` : "engine only"}
                  </td>
                  <td>{edgeStatus(r.edge_status) === "Unvalidated" ? PAPER_ONLY : edgeStatus(r.edge_status)}</td>
                  <td>{r.side ? `${r.side} ${r.entry?.toPrecision(7)} / stop ${r.stop?.toPrecision(7)} / target ${r.target1?.toPrecision(7)}` : "no plan"}</td>
                  <td>
                    {r.status === "open" ? `open (${r.bars_seen} of ${r.horizon_bars} bars)` : r.status === "no_plan" ? "not scored" : `${OUTCOME[r.outcome ?? ""]}${r.ambiguous ? " (ambiguous bar)" : ""}`}
                    {r.paper_note ? <small className="ai-sub">{r.paper_note}</small> : null}
                  </td>
                  <td>{r.r === null ? "" : `${r.r >= 0 ? "+" : ""}${r.r.toFixed(2)}R`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
