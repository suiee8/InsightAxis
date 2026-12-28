"use client";

import { PUBLIC_LIVE } from "@/lib/config";
import { negativeExpectancy, NEGATIVE_EXPECTANCY } from "@/lib/replay-warning";
import { EdgeStatusLabel, type EdgeStatus } from "@/components/EdgeStatus";
import { defaults, labels, type Policy } from "@/lib/plan-quality";
import { barrierPayoff } from "@/lib/reference-tools";
import { EvidenceTable } from "./EvidenceTable";
import { PositionRisk } from "./PositionRisk";
import { AskPanel } from "./AskPanel";
import { LearningOutcome } from "./LearningOutcome";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { OVERLAY_GROUPS, type ForwardReview, type OverlayItem, type Verdict } from "@insightaxis/agent";
import { useDashboard } from "@/lib/dashboard-store";
import { overlayKey, useVerdictOverlay } from "@/lib/verdict-overlay-store";
import { Icon } from "../icons";

import { LiveOff } from "./LiveOff";

type DisplayVerdict = Verdict & { edgeStatus?: EdgeStatus; recorded?: boolean; forwardReview?: ForwardReview | null };
import { PerpPlanPanel } from "./PerpPlanPanel";
import type { PaperPlan } from "@/lib/perp-plan";
type Run = {state:"unavailable";message:string} | { state: "idle" } | { state: "running" } | { state: "error"; message: string } | { state: "done"; verdict: DisplayVerdict } | {state:"plan";plan:PaperPlan};
type PaperAssessment = {
  status: "collecting" | "paper" | "abstain" | "awaiting_capture" | "missed_capture" | "timeframe_unavailable" | "unavailable" | "inconclusive" | "late_capture";
  trial?: string; remaining_ms?: number; close_at?: number; probability?: number; expected_net_r?: number;
  probability_interval?: [number, number]; stress_interval?: [number, number]; sample_count?: number;
  plan?: { entry: number; stop: number; target1: number; rr1: number; side: "long" | "short" };
  context?: Record<string, number | string | null>;
};

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });


export function VerdictPanel({ children, live = true, disabledKnown = false }: { children?: ReactNode; live?: boolean; disabledKnown?: boolean }) {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [paper, setPaper] = useState<PaperAssessment | null>(null);
  const [providers, setProviders] = useState<number | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const key = overlayKey(sel.venue, sel.symbol, tf);
  const lastKey = useRef(key);
  const [settings,setSettings]=useState<Policy>(defaults);
  const paperPlan = !PUBLIC_LIVE && sel.symbol.endsWith(":USDT");
  useEffect(() => {
    if (!live || !paperPlan) return;
    const refresh = () => {
      if (!document.hidden) void fetch("/api/v1/learning/quant/warm?" + new URLSearchParams({symbol:sel.symbol,timeframe:tf}), {
        method:"POST", headers:{"content-type":"application/json"}, body:"{}", signal:AbortSignal.timeout(25000)
      }).catch(()=>undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange",refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange",refresh); };
  },[live,paperPlan,sel.symbol,tf]);
  const showOverlay = useVerdictOverlay((s) => s.show);
  const clearOverlay = useVerdictOverlay((s) => s.clear);

  useEffect(() => {
    let stop = false;
    if (!live || PUBLIC_LIVE) return;
    fetch("/api/ai/status", { cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { configured?: number } | null) => {
        if (!stop) setProviders(j?.configured ?? null);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [live]);

  useEffect(() => () => ctl.current?.abort(), []);

  // A verdict belongs to one symbol and timeframe. Showing it, or its overlay, on another would be wrong.
  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      ctl.current?.abort();
      setRun({ state: "idle" });
      setPaper(null);
      clearOverlay();
    }
  }, [key, clearOverlay]);

  const analyze = async (): Promise<void> => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    clearOverlay();
    setRun({ state: "running" });
    setPaper(null);
    try {
      const res = PUBLIC_LIVE
        ? await fetch("/api/v1/market-read?" + new URLSearchParams({venue:sel.venue,symbol:sel.symbol,timeframe:tf}), {signal:c.signal})
        : await fetch("/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venue: sel.venue, symbol: sel.symbol, timeframe: tf, paperPlan,policy:settings }),
        signal: paperPlan ? AbortSignal.any([c.signal, AbortSignal.timeout(9500)]) : c.signal,
      });
      const body = (await res.json()) as Verdict | { detail?: string };
      if (!res.ok) throw new Error((body as { detail?: string }).detail ?? `HTTP ${res.status}`);
      if (!c.signal.aborted && ctl.current === c && lastKey.current === key) {
        if (paperPlan) {
          if ("unavailable" in body && body.unavailable) {
            const failure=body as unknown as {codes:string[];reasons:string[]};
            setRun({state:"unavailable",message:[...failure.codes,...failure.reasons].join(" · ")});
            return;
          }
          const plan = body as PaperPlan;
          setRun({state:"plan",plan});
          showOverlay(key,plan.overlay,plan.asOf);
          return;
        }
        const v = body as DisplayVerdict;
        setRun({ state: "done", verdict: v });
        showOverlay(key, v.overlay ?? [], v.asOf);
        if (PUBLIC_LIVE) return;
        if (!["15m", "1h", "4h", "1d"].includes(tf)) {
          setPaper({ status: "timeframe_unavailable" });
          return;
        }
        const params = new URLSearchParams({ venue: sel.venue, symbol: sel.symbol, timeframe: tf, as_of: String(v.asOf) });
        const readPaper = async (): Promise<void> => {
          try {
            const response = await fetch(`/api/v1/learning/quant/assessment?${params}`, {
              cache: "no-store", signal: AbortSignal.any([c.signal, AbortSignal.timeout(4_000)]),
            });
            const assessment: PaperAssessment = response.ok ? await response.json() as PaperAssessment : { status: "unavailable" };
            if (c.signal.aborted || ctl.current !== c || lastKey.current !== key) return;
            setPaper(assessment);
            if (assessment.status === "awaiting_capture" && assessment.remaining_ms != null) {
              window.setTimeout(() => { if (!c.signal.aborted) void readPaper(); }, Math.min(10_000, assessment.remaining_ms + 250));
            }
            const plan = assessment.plan;
            if (plan) {
              const levels = [["entry", "Entry", "entry"], ["stop", "Stop", "stop"], ["target1", "TP", "target"]] as const;
              const items: OverlayItem[] = levels.map(([field, label, tone]) => ({
                id: `paper.${field}`, group: "paper", kind: "line", from: v.asOf, price: plan[field], tone,
                label: `Paper ${label} ${plan[field].toLocaleString(undefined, { maximumFractionDigits: 8 })}`,
                facts: assessment.trial ? [assessment.trial] : [],
              }));
              useVerdictOverlay.getState().append(key, items);
            }
          } catch {
            if (!c.signal.aborted && ctl.current === c && lastKey.current === key) setPaper({ status: "unavailable" });
          }
        };
        void readPaper();
      }
    } catch (e) {
      if (c.signal.aborted || ctl.current !== c || lastKey.current !== key) return;
      setRun({ state: "error", message: e instanceof Error && e.name === "TimeoutError" ? "The analysis timed out. Retry after the chart refreshes." : e instanceof Error ? e.message : "The analysis failed." });
    }
  };

  const running = run.state === "running";
  return (
    <aside className="panel verdict" aria-labelledby="verdict-title" data-build="card">
      <div className="panel-head">
        <h2 id="verdict-title">Analyst verdict</h2>
        <Link className="mini-btn" href="/learning">Learning</Link>
        <button type="button" className="vd-run" onClick={() => void analyze()} disabled={running || !live} aria-busy={running}>
          {running ? "Analyzing…" : (run.state === "done" || run.state === "plan") ? "Analyze again" : "Analyze"}
        </button>
      </div>
      <div aria-live="polite" className="vd-body">
        {live && paperPlan && <details className="vd-note"><summary>Discretionary plan settings</summary>
          <p>1h, 4h and daily · Metals from 4h. A structural stop may exceed the maximum ATR. Settings apply on the next analysis only.</p>
          {(Object.keys(labels) as (keyof Policy)[]).map(k=><label key={k} style={{display:"flex",justifyContent:"space-between"}}>
            {labels[k]}<input type="number" min="0.001" step="any" style={{width:"6em"}} value={settings[k]} onChange={e=>setSettings({...settings,[k]:Number(e.target.value)})}/></label>)}
          <button className="mini-btn" onClick={()=>setSettings(defaults)}>Reset defaults</button>
        </details>}
        {live && paperPlan && <EvidenceTable key={sel.symbol} symbol={sel.symbol} timeframe={tf} />}
        {!live ? (disabledKnown ? <LiveOff label="Analyst verdict" /> : <p className="ai-sub">Checking market feed settings.</p>)
          : run.state === "idle" ? paperPlan ? <p className="vd-note">Analyze closed candles and compare paper setups. Unvalidated: paper trading only.</p> : PUBLIC_LIVE ? <p>Analyze completed Binance candles. For paper trading only.</p> : <Idle providers={providers} /> : null}
        {run.state==="unavailable" && <><div className="tier-labels"><strong>Unvalidated</strong><strong>No trade</strong></div>
          <p>{run.message}</p><p>Why no evidence of an edge · Waiting for a verified market frame. No paper entry was created.</p></>}
        {run.state === "plan" && <><PerpPlanPanel plan={run.plan} chart={key}/><OverlayControls/></>}
        {running ? <p className="vd-note">{PUBLIC_LIVE ? "Analyzing completed candles…" : paperPlan ? "Checking cached candles and research…" : "Running the tools on the server, then asking the model to write it up. This can take up to a minute."}</p> : null}
        {run.state === "error" ? (
          <p className="vd-error" role="alert">
            {run.message === "Failed to fetch" ? "The analysis service is unreachable. It is safe to try again." : run.message}{" "}
            <button type="button" className="button mini-btn" onClick={() => void analyze()}>Retry analysis</button>
          </p>
        ) : null}
        {run.state === "done" ? <>{!PUBLIC_LIVE && <PaperResult paper={paper} verdict={run.verdict} />}<Result v={run.verdict} /></> : null}
      </div>
      {children}
    </aside>
  );
}

function PaperResult({ paper, verdict }: { paper: PaperAssessment | null; verdict: DisplayVerdict }) {
  const message = {
    collecting: "Collecting evidence. A calibrated probability will appear once the study has enough comparable outcomes.",
    paper: paper?.plan && (!verdict.plan || paper.plan.side !== verdict.plan.side || paper.plan.entry !== verdict.plan.entry || paper.plan.stop !== verdict.plan.stop || paper.plan.target1 !== verdict.plan.targets[0])
      ? "The paper model selected different levels." : "The paper model supports this setup.",
    abstain: verdict.plan ? "The paper model abstained because no setup met its cost and evidence requirements." : "No paper setup met the entry requirements.",
    awaiting_capture: "Waiting for the paper observation at this candle close.",
    missed_capture: "No paper observation was recorded before the deadline for this candle.",
    late_capture: "The observation came in after the admission deadline, so this chart has no paper setup.",
    inconclusive: "The validation trial did not establish an improvement over the current engine.",
    timeframe_unavailable: "Paper studies run on 15m, 1h, 4h and 1d. This interval uses technical analysis only.",
    unavailable: "Paper assessment is temporarily unavailable.",
  };
  const context = paper?.context;
  const metric = (key: string, scale = 1) => typeof context?.[key] === "number" ? `${(context[key] * scale).toFixed(2)}` : "Unavailable";
  return <section className="vd-ov" aria-label="Paper model">
    <h3>Paper model</h3>
    <p>{paper ? message[paper.status] : "Checking paper evidence…"}</p>
    {paper?.close_at ? <p>Candle closed {when(paper.close_at)}</p> : null}
    {paper?.plan && paper.probability !== undefined && paper.expected_net_r !== undefined ? <p>
      {paper.plan.rr1.toFixed(2)} gross reward to risk · {paper.expected_net_r.toFixed(2)} expected net R · {(paper.probability * 100).toFixed(1)}% target probability
      {paper.probability_interval ? ` (${paper.probability_interval.map(value => `${(value * 100).toFixed(0)}%`).join("–")} observed interval, ${paper.sample_count} outcomes)` : ""}
    </p> : null}
    {context?.status === "analysis_unavailable" ? <p>Captured {context.closed_bars} closed candles. The engine needs more history for this interval.</p> : null}
    {context && !context.status ? <details><summary>Market context</summary><p>
      20-bar return {metric("market_return", 100)}% · Relative return {metric("relative_return", 100)}% · Volume ratio {metric("volume_ratio")} · Taker imbalance {metric("taker_imbalance", 100)}% · Funding {metric("funding_pct")}% · Open interest {metric("open_interest")}
    </p></details> : null}
  </section>;
}

function Idle({ providers }: { providers: number | null }) {
  return (
    <div className="empty">
      <Icon name="pulse" />
      <h3>No verdict yet</h3>
      <p>
        Analyze this chart alongside the 15m, 1H, 4H and daily timeframes using indicators, patterns and Elliott Wave.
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

function Result({ v }: { v: DisplayVerdict }) {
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
          {v.probabilityReason && ["4h", "1d"].includes(v.timeframe) && (
            <span className="vd-conf">Plan win probability · {v.planWinProbability == null
              ? v.probabilityReason
              : `${(100 * v.planWinProbability).toFixed(1)}% over ${v.probabilityHorizonBars} bars`}</span>
          )}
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
      <EdgeStatusLabel status={v.edgeStatus} />

      {v.recorded === false && <p className="vd-note" role="status">This analysis could not be saved for outcome tracking.</p>}
      {v.adaptive && <div className="vd-note">
        <strong>Adaptive review · {v.adaptive.action}</strong>
        {v.adaptive.originalConfidence != null && <> · Original confidence {v.adaptive.originalConfidence}/100</>}
        {v.adaptive.loss != null && <> · Estimated loss {(100*v.adaptive.loss).toFixed(1)}%</>}
        {v.adaptive.expected != null && <> · Expected {v.adaptive.expected.toFixed(2)}R</>}
        {v.adaptive.similar != null && <> · {v.adaptive.similar} comparable trades</>}
        {v.adaptive.historicalLoss != null && <> · Historical loss {(100*v.adaptive.historicalLoss).toFixed(1)}%</>}
        {v.adaptive.reason && <p>{v.adaptive.reason}</p>}
      </div>}
      {v.forwardReview && <p className="vd-note">
        {v.forwardReview.status === "collecting"
          ? `Forward review has ${v.forwardReview.sampleCount} of ${v.forwardReview.needed} comparable resolved plans.`
          : `Forward review: earlier ${v.forwardReview.earlierMeanR?.toFixed(2)}R and later ${v.forwardReview.laterMeanR?.toFixed(2)}R after estimated fees and slippage.`}
        {v.forwardReview.status === "caution" && " Both windows were negative. This setup is flagged for research review."}
      </p>}

      {p ? <PlanTable v={v} money={money} /> : null}
      {p && v.recorded && <LearningOutcome key={v.id} id={v.id} timeframe={v.timeframe} money={money} />}

      <p className="vd-uncal">Confidence and scenario weights: relative weight of the evidence, uncalibrated. Not probabilities.</p>

      {v.confidence === "high" && !gate?.open ? (
        <p className="vd-note vd-gate" role="note">
          The Strong rating is unavailable. {gate ? gate.reason : "The ledger could not be read"}. Review past outcomes in Collection.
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
          <h3>Timeframe agreement</h3>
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
      {!PUBLIC_LIVE && <AskPanel verdictId={v.id} />}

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

function PlanTable({ v, money }: { v: DisplayVerdict; money: (x: number) => string }) {
  const p = v.plan as NonNullable<Verdict["plan"]>;
  const first = p.targets[0];
  const payoff = first == null ? null : barrierPayoff(p.entry, p.stop, first);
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
            <td colSpan={3}>{p.basis.join(" ")} Gross reward to risk uses the displayed entry.
              {payoff && <p>
                {payoff.win <= 0
                  ? <strong>TP1 does not cover estimated trading costs.</strong>
                  : <>TP1 pays {(payoff.win / payoff.loss).toFixed(2)} times the stop loss after costs.</>}
                {" "}Assumes 0.10% fees and 0.02% slippage per side. Funding and gaps are excluded.
              </p>}
            </td>
          </tr>
        </tfoot>
      </table>
      <PositionRisk verdictId={v.id} money={money} status={v.edgeStatus} />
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
