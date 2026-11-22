"use client";

import { negativeExpectancy, NEGATIVE_EXPECTANCY } from "@/lib/replay-warning";
import { AskPanel } from "./AskPanel";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { OVERLAY_GROUPS, positionSize, type Verdict } from "@insightaxis/agent";
import { useDashboard } from "@/lib/dashboard-store";
import { overlayKey, useVerdictOverlay } from "@/lib/verdict-overlay-store";
import { Icon } from "../icons";

type Run = { state: "idle" } | { state: "running" } | { state: "error"; message: string } | { state: "done"; verdict: Verdict };

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const RISK_KEY = "ia.risk.v1";

export function VerdictPanel({ children }: { children?: ReactNode }) {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [providers, setProviders] = useState<number | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const key = overlayKey(sel.venue, sel.symbol, tf);
  const lastKey = useRef(key);
  const showOverlay = useVerdictOverlay((s) => s.show);
  const clearOverlay = useVerdictOverlay((s) => s.clear);

  useEffect(() => {
    let stop = false;
    fetch("/api/ai/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { configured?: number } | null) => {
        if (!stop) setProviders(j?.configured ?? null);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [run.state]);

  // A verdict belongs to one symbol and timeframe. Showing it, or its overlay, on another would be wrong.
  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      ctl.current?.abort();
      setRun({ state: "idle" });
      clearOverlay();
    }
  }, [key, clearOverlay]);

  const analyze = async (): Promise<void> => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setRun({ state: "running" });
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venue: sel.venue, symbol: sel.symbol, timeframe: tf }),
        signal: c.signal,
      });
      const body = (await res.json()) as Verdict | { detail?: string };
      if (!res.ok) throw new Error((body as { detail?: string }).detail ?? `HTTP ${res.status}`);
      if (lastKey.current === key) {
        const v = body as Verdict;
        setRun({ state: "done", verdict: v });
        showOverlay(key, v.overlay ?? [], v.asOf);
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setRun({ state: "error", message: e instanceof Error ? e.message : "The analysis failed." });
    }
  };

  const running = run.state === "running";
  return (
    <aside className="panel verdict" aria-labelledby="verdict-title" data-build="card">
      <div className="panel-head">
        <h2 id="verdict-title">Analyst verdict</h2>
        <button type="button" className="vd-run" onClick={() => void analyze()} disabled={running} aria-busy={running}>
          {running ? "Analyzing…" : run.state === "done" ? "Analyze again" : "Analyze"}
        </button>
      </div>
      <div aria-live="polite" className="vd-body">
        {run.state === "idle" ? <Idle providers={providers} /> : null}
        {running ? <p className="vd-note">Running the tools on the server, then asking the model to write it up. This can take up to a minute.</p> : null}
        {run.state === "error" ? (
          <p className="vd-error" role="alert">
            {run.message}
          </p>
        ) : null}
        {run.state === "done" ? <Result v={run.verdict} /> : null}
      </div>
      {children}
      <div className="verdict-foot">Information only, not investment advice.</div>
    </aside>
  );
}

function Idle({ providers }: { providers: number | null }) {
  return (
    <div className="empty">
      <Icon name="atlas" />
      <h3>No verdict yet</h3>
      <p>
        Analyze runs the indicator, pattern and Elliott Wave engines on this chart and on 1D, 4H, 1H and 15m. Every number in the verdict comes from a tool result. &ldquo;No
        trade&rdquo; is a valid answer.
      </p>
      <p className="vd-hint">
        {providers === null
          ? null
          : providers === 0 ? (
              <>
                No AI model is set up, so the verdict is built from the engines alone. <Link href="/settings/ai">Add an AI model</Link> to have it written up.
              </>
            ) : (
              <>
                {providers} AI model{providers === 1 ? "" : "s"} set up. <Link href="/settings/ai">Manage AI models</Link>
              </>
            )}
      </p>
    </div>
  );
}

function decimals(facts: Verdict["facts"]): number {
  const p = facts.find((f) => f.id === "price.last");
  return p ? (p.display.split(".")[1]?.length ?? 0) : 2;
}

const BIAS_WORD: Record<string, string> = { long: "long", short: "short", neutral: "neutral", unavailable: "n/a" };

function Result({ v }: { v: Verdict }) {
  const p = v.plan;
  const d = decimals(v.facts);
  const money = (x: number): string => x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const model = v.source === "model" && v.provider;
  const gate = v.strongGate;
  return (
    <div className="vd">
      <div className="vd-top">
        <div className="vd-bias" data-bias={v.bias}>
          <span className="vd-bias-word">{v.biasLabel ?? v.bias}</span>
          <span className="vd-conf" title="Set by a rule from how much of the evidence agrees and how many signals there are. A model never chooses it. It is not a probability.">
            Confidence: {v.confidence} ·{" "}
            {v.bias === "long" || v.bias === "short" ? `${v.confidenceScore}/100` : `evidence lean ${v.confidenceScore}/100 (${v.bias === "no_trade" ? "no valid plan" : "below the trade threshold"})`}
          </span>
        </div>
        <div className="vd-source" data-source={v.source}>
          {model ? (
            <>
              Written by <strong>{model.label}</strong> · {model.model}
            </>
          ) : (
            <>
              <strong>Engine-only verdict</strong> (no model wrote this)
            </>
          )}
        </div>
      </div>
      <p className="vd-uncal">Confidence and scenario weights: relative weight of the evidence, uncalibrated. Not probabilities.</p>

      {v.confidence === "high" && !gate?.open ? (
        <p className="vd-note vd-gate" role="note">
          Strong is locked. {gate ? gate.reason : "The ledger could not be read"}. See Collection &gt; Verdict ledger.
        </p>
      ) : null}

      {v.flags.unmodelledStructurePossible ? (
        <div className="vd-flag" role="note">
          <strong>Unmodelled structure possible.</strong> The Elliott Wave engine does not model diagonals, triangles or complex corrections, and the best count may
          be a weak fit.
        </div>
      ) : null}

      <p className="vd-summary">{v.summary}</p>

      {v.confidenceFactors?.length ? (
        <section>
          <h3>Top factors</h3>
          <ol className="vd-factors">
            {v.confidenceFactors.map((f, i) => (
              <li key={i} data-dir={f.dir}>
                {f.text}
              </li>
            ))}
          </ol>
          {v.confidenceCaps.length ? <p className="vd-small">{v.confidenceCaps.join("; ")}.</p> : null}
        </section>
      ) : null}

      {v.timeframes?.length ? (
        <section>
          <h3>By timeframe</h3>
          <table className="vd-tf">
            <thead>
              <tr>
                <th scope="col">Timeframe</th>
                <th scope="col">Lean</th>
                <th scope="col">Balance</th>
                <th scope="col">Signals</th>
              </tr>
            </thead>
            <tbody>
              {v.timeframes.map((r) => (
                <tr key={r.timeframe} data-bias={r.bias} aria-current={r.chart ? "true" : undefined}>
                  <th scope="row">
                    {r.timeframe === "1d" ? "1D" : r.timeframe.toUpperCase()}
                    {r.chart ? " (chart)" : ""}
                  </th>
                  <td>{r.bias === "unavailable" ? `n/a: ${r.reason ?? "no data"}` : BIAS_WORD[r.bias]}</td>
                  <td>{r.balance === null ? "" : r.balance.toFixed(2)}</td>
                  <td>{r.bias === "unavailable" ? "" : r.signals}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {v.scenarios?.length ? (
        <section>
          <h3>Scenarios</h3>
          <ul className="vd-scen">
            {v.scenarios.map((s) => (
              <li key={s.role} data-role={s.role}>
                <strong>
                  {s.role === "primary" ? "Primary" : "Alternate"}: {s.side}
                </strong>{" "}
                <span className="vd-w" title={s.weightLabel}>
                  weight {s.weight}/100
                </span>
                {s.planValid ? "" : " · no valid plan"}
                <span className="vd-small">
                  {s.text} Ends on: {s.invalidation}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {p ? <PlanTable v={v} money={money} /> : null}

      {v.ew?.some((e) => e.primary) ? (
        <section>
          <h3>Elliott Wave</h3>
          <ul className="vd-ew">
            {v.ew
              .filter((e) => e.primary)
              .map((e) => (
                <li key={e.degree}>
                  <strong>{e.degree}</strong>: {e.primary?.type}, waves {e.primary?.waves}, {e.primary?.score}; invalid on a {e.primary?.invalidation}.
                  {e.alternate ? (
                    <span className="vd-small">
                      Alternate: {e.alternate.type}, waves {e.alternate.waves}, {e.alternate.score}; invalid on a {e.alternate.invalidation}.
                    </span>
                  ) : (
                    <span className="vd-small">No alternate count passes the rules.</span>
                  )}
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {v.reasons.length ? (
        <section>
          <h3>Why</h3>
          <ul>
            {v.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {v.risks.length ? (
        <section>
          <h3>Risks</h3>
          <ul>
            {v.risks.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {v.changeMind?.length ? (
        <section>
          <h3>What would change my mind</h3>
          <ul className="vd-mind">
            {v.changeMind.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {v.unavailable.length ? (
        <section>
          <h3>Not available, not used</h3>
          <ul className="vd-unav">
            {v.unavailable.map((u) => (
              <li key={u.id}>
                <strong>{u.id.replace(/_/g, " ")}</strong>: {u.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ReplayBlock v={v} />
      <AskPanel verdictId={v.id} />

      <OverlayControls />

      <section>
        <h3>Notes</h3>
        <ul className="vd-caveats">
          {v.caveats.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      </section>

      <details className="vd-details">
        <summary>How this was made</summary>
        {v.source === "engine" && v.fallbackReason ? <p>Engine-only because: {v.fallbackReason}</p> : null}
        <dl>
          <dt>As of</dt>
          <dd>
            {when(v.asOf)} · {v.symbol} · {v.venue} · {v.timeframe}
          </dd>
          <dt>Provider and model</dt>
          <dd>{model ? `${model.label} · ${model.model} (${model.preset})` : "none (engine-only)"}</dd>
          <dt>Evidence</dt>
          <dd>
            balance {v.evidence.balance.toFixed(2)} from {v.evidence.count} signals (bull {v.evidence.bull.toFixed(2)}, bear {v.evidence.bear.toFixed(2)})
          </dd>
          <dt>Packet hash</dt>
          <dd className="vd-hash">{v.packetHash}</dd>
          <dt>Validation</dt>
          <dd>{v.validation.retried ? "passed after one retry" : v.source === "model" ? "passed first time" : "engine text passes the same validator"}</dd>
        </dl>
        {v.attempts.length ? (
          <>
            <h4>Provider attempts</h4>
            <ul>
              {v.attempts.map((a, i) => (
                <li key={i}>
                  {a.provider} · {a.model}: {a.ok ? "answered" : `failed (${a.error ?? "error"})`}
                  {a.ms !== undefined ? ` · ${a.ms} ms` : ""}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <h4>Engines and tools used</h4>
        <p className="vd-engines">{v.enginesUsed.map((e) => `${e.id} ${e.version}`).join(", ")}</p>
        <h4>Facts the tools measured</h4>
        <table className="vd-facts">
          <thead>
            <tr>
              <th scope="col">Fact</th>
              <th scope="col">Value</th>
            </tr>
          </thead>
          <tbody>
            {v.facts.map((f) => (
              <tr key={f.id}>
                <td>
                  {f.label}
                  <span className="vd-fid">{f.id}</span>
                </td>
                <td>{f.display}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function readRisk(): { account: string; pct: string } {
  try {
    const j = JSON.parse(localStorage.getItem(RISK_KEY) ?? "{}") as { account?: unknown; pct?: unknown };
    return { account: typeof j.account === "string" ? j.account : "", pct: typeof j.pct === "string" ? j.pct : "1" };
  } catch {
    return { account: "", pct: "1" };
  }
}

/** Plan table with the risk calculator. Account size and risk % stay in this browser; they are never sent anywhere. */
function PlanTable({ v, money }: { v: Verdict; money: (x: number) => string }) {
  const p = v.plan as NonNullable<Verdict["plan"]>;
  const [risk, setRisk] = useState(() => (typeof window === "undefined" ? { account: "", pct: "1" } : readRisk()));
  const save = (next: { account: string; pct: string }): void => {
    setRisk(next);
    try {
      localStorage.setItem(RISK_KEY, JSON.stringify(next));
    } catch {
      /* this visit only */
    }
  };
  const size = positionSize({ account: Number(risk.account), riskPct: Number(risk.pct), entry: p.entry, stop: p.stop });
  const units = size ? size.units.toLocaleString("en-US", { maximumSignificantDigits: 6 }) : "";
  return (
    <section>
      <table className="vd-plan">
        <caption>{p.side === "long" ? "Long" : "Short"} plan</caption>
        <tbody>
          <tr>
            <th scope="row">Entry zone</th>
            <td>
              {money(p.entryZone[0])} to {money(p.entryZone[1])}
            </td>
            <td />
          </tr>
          <tr>
            <th scope="row">Entry</th>
            <td>{money(p.entry)}</td>
            <td />
          </tr>
          <tr>
            <th scope="row">Stop</th>
            <td>{money(p.stop)}</td>
            <td />
          </tr>
          {p.targets.map((t, i) => (
            <tr key={i}>
              <th scope="row">TP{i + 1}</th>
              <td>{money(t)}</td>
              <td className="vd-rr">{(p.rr[i] ?? 0).toFixed(2)}R</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}>{p.basis.join(" ")} Reward to risk is measured from the entry, the worse end of the zone.</td>
          </tr>
        </tfoot>
      </table>
      <div className="vd-risk" role="group" aria-labelledby="vd-risk-title">
        <h4 id="vd-risk-title">Position size</h4>
        <label>
          <span>Account</span>
          <input inputMode="decimal" value={risk.account} onChange={(e) => save({ ...risk, account: e.target.value })} placeholder="e.g. 10000" aria-describedby="vd-risk-note" />
        </label>
        <label>
          <span>Risk %</span>
          <input inputMode="decimal" value={risk.pct} onChange={(e) => save({ ...risk, pct: e.target.value })} aria-describedby="vd-risk-note" />
        </label>
        <p className="vd-small" aria-live="polite">
          {size
            ? `${units} units, ${money(size.notional)} notional; ${money(size.riskAmount)} lost if the stop fills${size.leverage > 1 ? `; needs ${size.leverage.toFixed(1)}x leverage` : ""}.`
            : "Enter your account size and the share of it you accept losing at the stop."}
        </p>
        <p className="vd-small" id="vd-risk-note">
          Stays in this browser. Not sent to the server or to a model. Slippage and fees are not included.
        </p>
      </div>
    </section>
  );
}

function OverlayControls() {
  const ov = useVerdictOverlay();
  if (!ov.items.length) return null;
  return (
    <section className="vd-ov" aria-labelledby="vd-ov-title">
      <h3 id="vd-ov-title">On the chart</h3>
      <label className="ai-check">
        <input type="checkbox" checked={ov.on} onChange={(e) => ov.setOn(e.target.checked)} data-ov="all" />
        Show the verdict overlay
      </label>
      {OVERLAY_GROUPS.map((g) => {
        const items = ov.items.filter((i) => i.group === g.id);
        if (!items.length) return null;
        const shown = items.filter((i) => !ov.hidden.includes(i.id)).length;
        return (
          <div key={g.id} className="vd-ov-group">
            <label className="ai-check">
              <input type="checkbox" checked={shown === items.length} disabled={!ov.on} onChange={(e) => ov.setGroup(g.id, e.target.checked)} data-ov-group={g.id} />
              {g.label} ({shown}/{items.length})
            </label>
            <details>
              <summary>Items</summary>
              <ul>
                {items.map((i) => (
                  <li key={i.id}>
                    <label className="ai-check">
                      <input type="checkbox" checked={!ov.hidden.includes(i.id)} disabled={!ov.on} onChange={() => ov.toggleItem(i.id)} data-ov-item={i.id} />
                      {i.label}
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        );
      })}
    </section>
  );
}

interface ReplayGroup {
  n: number;
  status: string;
  needed?: number;
  win_rate?: number;
  mean_r?: number;
}

interface ReplayStats {
  available: boolean;
  reason?: string;
  created_at?: number;
  first_ts?: number;
  last_ts?: number;
  setup?: string | null;
  band?: string | null;
  engineMatches?: boolean | null;
  out?: { overall: ReplayGroup; setup: ReplayGroup | null; band: ReplayGroup | null; trades: number };
  in?: { overall: ReplayGroup; trades: number };
}

function RG({ g }: { g: ReplayGroup | null | undefined }) {
  if (!g || g.n === 0) return <>no trades</>;
  if (g.status !== "ok") return <>insufficient data (n={g.n})</>;
  return (
    <>
      won {Math.round((g.win_rate ?? 0) * 100)}% of n={g.n}, mean {(g.mean_r ?? 0).toFixed(2)}R
    </>
  );
}

/** Replayed history of this market (out of sample), shown next to the verdict. Frequencies always carry n. */
function ReplayBlock({ v }: { v: Verdict }) {
  const s = v.replayStats as ReplayStats | undefined;
  // Out-of-sample lines with 30 or more trades whose mean R after costs is at or below zero.
  const warn: string[] = [];
  if (s?.available) {
    if (negativeExpectancy(s.out?.overall)) warn.push(`this market, n=${s.out?.overall.n}, mean ${(s.out?.overall.mean_r ?? 0).toFixed(2)}R`);
    if (negativeExpectancy(s.out?.setup)) warn.push(`setup "${v.setup}", n=${s.out?.setup?.n}, mean ${(s.out?.setup?.mean_r ?? 0).toFixed(2)}R`);
    if (negativeExpectancy(s.out?.band)) warn.push(`confidence band ${s.band}, n=${s.out?.band?.n}, mean ${(s.out?.band?.mean_r ?? 0).toFixed(2)}R`);
  }
  return (
    <section className="vd-replay" aria-labelledby="vd-replay-title">
      <h3 id="vd-replay-title">Replayed history</h3>
      {!s || !s.available ? (
        <p className="vd-small">
          {s?.reason ?? "No replay yet"}. Run one in <Link href="/backtest">Backtest &gt; Replay the analyst</Link>.
        </p>
      ) : (
        <>
          {warn.length ? (
            <p className="vd-flag vd-replay-warn" role="note" data-testid="replay-warning">
              <strong>{NEGATIVE_EXPECTANCY}</strong> ({warn.join("; ")}).
            </p>
          ) : null}
          <ul className="vd-small vd-replay-list">
            <li>
              This market, out of sample: <RG g={s.out?.overall} />
            </li>
            <li>
              Setup &ldquo;{v.setup}&rdquo;: <RG g={s.out?.setup} />
            </li>
            <li>
              Confidence band {s.band}: <RG g={s.out?.band} />
            </li>
            <li>
              In sample, for comparison: <RG g={s.in?.overall} />
            </li>
          </ul>
          <p className="vd-small">
            Replayed engine-only verdicts, {when(s.first_ts ?? 0)} to {when(s.last_ts ?? 0)}, after fees and slippage.
            {s.engineMatches === false ? " Made with a different engine version than this verdict." : ""}
          </p>
        </>
      )}
    </section>
  );
}