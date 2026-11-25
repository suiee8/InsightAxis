"use client";

import { EdgeStatusLabel, type EdgeStatus } from "@/components/EdgeStatus";
import { useCallback, useEffect, useState } from "react";
import { RunProvenance, type Provenance } from "./RunProvenance";
import { RiskEstimate, type RiskSimulation } from "./RiskEstimate";
import { useDashboard } from "@/lib/dashboard-store";

export interface Group {
  n: number;
  status: string;
  needed?: number;
  win_rate?: number;
  win_rate_ci?: [number, number];
  mean_r?: number;
  mean_r_lcb?: number;
}

interface Segment {
  decisions: Record<string, number>;
  trades: number;
  outcomes: Record<string, number>;
  ambiguous: number;
  mean_cost_r: number | null;
  risk_simulation?: RiskSimulation;
  overall: Group;
  by_setup: Record<string, Group>;
  by_pattern: Record<string, Group>;
  by_wave_type: Record<string, Group>;
  by_side: Record<string, Group>;
  by_band: Record<string, Group>;
}

interface Summary {
  label: string;
  edge_status?: EdgeStatus;
  provenance?: Provenance;
  min_samples: number;
  split_at: number;
  first: number;
  last: number;
  open_at_end: number;
  in: Segment;
  out: Segment;
  engine: { fingerprint: string; agent_version: string };
  costs: { fee_bps_per_side: number; slippage_bps_per_side: number };
  horizon_bars: number;
}

interface Run {
  id: string;
  created_at: number;
  venue: string;
  symbol: string;
  timeframe: string;
  fingerprint: string;
  decisions: number;
  trades: number;
  summary: Summary;
}

const TFS = ["5m", "15m", "30m", "1h", "4h", "1d"];
const day = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

/** A group's numbers, or "insufficient data" with its sample size. Frequencies always come with n. */
export function GroupCell({ g }: { g: Group | undefined | null }) {
  if (!g || g.n === 0) return <>no trades</>;
  if (g.status !== "ok") return <>insufficient data (n={g.n}, needs {g.needed ?? 30})</>;
  return (
    <>
      won {pct(g.win_rate ?? 0)} of n={g.n} (95% range {pct(g.win_rate_ci?.[0] ?? 0)} to {pct(g.win_rate_ci?.[1] ?? 0)}), mean {(g.mean_r ?? 0).toFixed(2)}R after costs
    </>
  );
}

function SegmentTable({ s, title }: { s: Segment; title: string }) {
  const rows: [string, Record<string, Group>][] = [
    ["Setup", s.by_setup],
    ["Chart pattern", s.by_pattern],
    ["Wave type", s.by_wave_type],
    ["Side", s.by_side],
    ["Confidence score band", s.by_band],
  ];
  const d = s.decisions;
  return (
    <section aria-label={title} className="rp-seg">
      <h3>{title}</h3>
      <p className="ai-sub">
        {d.decisions ?? 0} decisions: {d.long ?? 0} long, {d.short ?? 0} short, {d.neutral ?? 0} neutral, {d.no_trade ?? 0} no trade. {s.trades} trades taken ({d.skipped_overlap ?? 0} plans skipped because a trade was still open). Outcomes:{" "}
        {Object.entries(s.outcomes).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}
        {s.ambiguous ? ` (${s.ambiguous} on a bar that touched both stop and target, counted as stopped)` : ""}.
        {s.mean_cost_r !== null ? ` Fees and slippage cost ${s.mean_cost_r.toFixed(3)}R per trade on average.` : ""}
      </p>
      <p>
        <strong>Overall:</strong> <GroupCell g={s.overall} />
      </p>
      <RiskEstimate estimate={s.risk_simulation} />
      <div className="ai-table-wrap" tabIndex={0} role="region" aria-label={`${title} breakdown`}>
        <table className="ai-table">
          <thead>
            <tr>
              <th scope="col">By</th>
              <th scope="col">Group</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.flatMap(([by, groups]) =>
              Object.entries(groups).map(([k, g], i) => (
                <tr key={`${by}|${k}`}>
                  <th scope="row">{i === 0 ? by : ""}</th>
                  <td>{k}</td>
                  <td>
                    <GroupCell g={g} />
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Replay of the analyst's engine-only verdict on this market's history. Results are labelled "replayed". */
export function ReplayPanel() {
  const sel = useDashboard((s) => s.selected);
  const dtf = useDashboard((s) => s.tf);
  const [tf, setTf] = useState<string>(TFS.includes(dtf) ? dtf : "1h");
  const [bars, setBars] = useState("2000");
  const [fee, setFee] = useState("10");
  const [slip, setSlip] = useState("2");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [shown, setShown] = useState<Run | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/v1/replay/runs?${new URLSearchParams({ venue: sel.venue, symbol: sel.symbol, timeframe: tf })}`);
    if (r.ok) {
      const j = (await r.json()) as { runs: Run[] };
      setRuns(j.runs);
      setShown((cur) => (cur && j.runs.some((x) => x.id === cur.id) ? cur : (j.runs[0] ?? null)));
    }
  }, [sel.venue, sel.symbol, tf]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load runs for this market
    void load();
  }, [load]);

  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/replay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venue: sel.venue, symbol: sel.symbol, timeframe: tf, bars: Number(bars), fee_bps: Number(fee), slippage_bps: Number(slip) }),
      });
      const j = (await r.json()) as { detail?: string; id?: string };
      if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`);
      await load();
      const full = await fetch(`/api/v1/replay/runs/${j.id}?trades=0`);
      if (full.ok) setShown((await full.json()) as Run);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The replay failed.");
    } finally {
      setBusy(false);
    }
  };

  const s = shown?.summary;
  return (
    <section className="ai-block" aria-labelledby="replay-title">
      <h2 id="replay-title">Replay the analyst</h2>
      <p className="ai-sub">
        Runs the engine-only verdict (no model) on every bar of {sel.symbol} ({sel.venue}) as if it were live, using only the bars up to that bar, then resolves each plan with the
        ledger&rsquo;s rules: target 1, stop, Elliott Wave invalidation or 48 bars. One trade at a time. Fees and slippage are charged on both legs. The engine&rsquo;s settings are fixed
        constants, not fitted to these results. The newest 30% of the period is out of sample and reported apart. Groups with fewer than 30 trades say &ldquo;insufficient data&rdquo;.
        Chart pattern hit rates use the resolved replay trades assigned to each pattern for this market and timeframe.
        Higher timeframes (4H, 1D) come from their own history, as in a live verdict, so they are present from the first decision. Order-book, funding and macro inputs have no history, so replayed verdicts are made without them.
      </p>
      <form
        className="ai-form bt-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          <span>Timeframe</span>
          <select value={tf} onChange={(e) => setTf(e.target.value)}>
            {TFS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Bars of history</span>
          <input value={bars} onChange={(e) => setBars(e.target.value)} inputMode="numeric" />
          <small>200 to 5,000. About 20 ms per bar on the test machine: 2,000 bars took 45 seconds.</small>
        </label>
        <label>
          <span>Fee per side (basis points)</span>
          <input value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          <span>Slippage per side (basis points)</span>
          <input value={slip} onChange={(e) => setSlip(e.target.value)} inputMode="decimal" />
        </label>
        <div className="ai-actions">
          <button type="submit" className="ai-btn" data-primary disabled={busy}>
            {busy ? "Replaying…" : "Run replay"}
          </button>
        </div>
      </form>
      {error ? (
        <p className="vd-error" role="alert">
          {error}
        </p>
      ) : null}
      {runs.length > 1 ? (
        <label className="ai-sub">
          Earlier runs:{" "}
          <select value={shown?.id ?? ""} onChange={(e) => setShown(runs.find((r) => r.id === e.target.value) ?? null)}>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {day(r.created_at)} · {r.timeframe} · {r.trades} trades · engine {r.fingerprint}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {s ? (
        <div className="rp-out" aria-live="polite" data-run={shown?.id}>
          <p className="badge" data-state="planned">
            Replayed
          </p>
          <p className="ai-sub">
            {shown?.symbol} {shown?.timeframe}: decisions from {day(s.first)} to {day(s.last)}. In sample until {day(s.split_at)}, out of sample after. Costs {s.costs.fee_bps_per_side} bp fee and{" "}
            {s.costs.slippage_bps_per_side} bp slippage per side. Engine {s.engine.fingerprint} (agent {s.engine.agent_version}).
            {s.open_at_end ? ` ${s.open_at_end} plan was still open at the end and is not counted.` : ""}
          </p>
          <EdgeStatusLabel status={s.edge_status} />
          <SegmentTable s={s.out} title="Out of sample (newest 30%)" />
          <SegmentTable s={s.in} title="In sample (oldest 70%)" />
          <RunProvenance run={shown?.id} data={s.provenance} />
        </div>
      ) : (
        <p className="ai-empty">No replay of this market and timeframe yet.</p>
      )}
    </section>
  );
}
