"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Verdict } from "@insightaxis/agent";
import { useDashboard } from "@/lib/dashboard-store";
import { Icon } from "../icons";

const BIAS_LABEL: Record<Verdict["bias"], string> = { long: "Long", short: "Short", neutral: "Neutral", no_trade: "No trade" };

type Run = { state: "idle" } | { state: "running" } | { state: "error"; message: string } | { state: "done"; verdict: Verdict };

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

interface Gate {
  strong_gate: { open: boolean; reason: string };
}

export function VerdictPanel({ children }: { children?: ReactNode }) {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [providers, setProviders] = useState<number | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const [gate, setGate] = useState<Gate["strong_gate"] | null>(null);
  const key = `${sel.venue}|${sel.symbol}|${tf}`;
  const lastKey = useRef(key);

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

  // "Strong" is shown only when the ledger has proven calibration for high-confidence verdicts.
  useEffect(() => {
    if (run.state !== "done") return;
    let stop = false;
    fetch("/api/v1/ledger/calibration")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Gate | null) => {
        if (!stop) setGate(j?.strong_gate ?? null);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [run.state]);

  // A verdict belongs to one symbol and timeframe. Showing it on another would be wrong.
  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      ctl.current?.abort();
      setRun({ state: "idle" });
    }
  }, [key]);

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
      if (lastKey.current === key) setRun({ state: "done", verdict: body as Verdict });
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
        {run.state === "done" ? <Result v={run.verdict} gate={gate} /> : null}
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
        Analyze runs the indicator, pattern and Elliott Wave engines on this chart. Every number in the verdict comes from a tool result. &ldquo;No trade&rdquo; is a
        valid answer.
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

const money = (x: number, facts: Verdict["facts"]): string => {
  const p = facts.find((f) => f.id === "plan.long.entry" || f.id === "plan.short.entry");
  const d = p ? (p.display.split(".")[1]?.length ?? 2) : 2;
  return x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};

function Result({ v, gate }: { v: Verdict; gate: Gate["strong_gate"] | null }) {
  const p = v.plan;
  const model = v.source === "model" && v.provider;
  return (
    <div className="vd">
      <div className="vd-top">
        <div className="vd-bias" data-bias={v.bias}>
          <span className="vd-bias-word">{BIAS_LABEL[v.bias]}</span>
          <span className="vd-conf" title="Set by a rule from how many signals agree. A model never chooses it.">
            Confidence: {v.confidence === "high" && gate?.open ? "strong" : v.confidence}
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

      {v.confidence === "high" && !gate?.open ? (
        <p className="vd-note vd-gate" role="note">
          Strong is locked. {gate ? gate.reason : "The ledger has not been read yet"}. See Collection &gt; Verdict ledger.
        </p>
      ) : null}

      {v.flags.unmodelledStructurePossible ? (
        <div className="vd-flag" role="note">
          <strong>Unmodelled structure possible.</strong> The Elliott Wave engine does not model diagonals, triangles or complex corrections, and the best count may
          be a weak fit.
        </div>
      ) : null}

      <p className="vd-summary">{v.summary}</p>

      {p ? (
        <table className="vd-plan">
          <caption>{p.side === "long" ? "Long" : "Short"} plan</caption>
          <tbody>
            <tr>
              <th scope="row">Entry</th>
              <td>{money(p.entry, v.facts)}</td>
              <td />
            </tr>
            <tr>
              <th scope="row">Stop</th>
              <td>{money(p.stop, v.facts)}</td>
              <td />
            </tr>
            {p.targets.map((t, i) => (
              <tr key={i}>
                <th scope="row">Target {i + 1}</th>
                <td>{money(t, v.facts)}</td>
                <td className="vd-rr">{(p.rr[i] ?? 0).toFixed(2)}R</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>{p.basis.join(" ")}</td>
            </tr>
          </tfoot>
        </table>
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
