"use client";

import type { Candidate, DegreeId } from "@insightaxis/ew-engine";
import type { Layer, PatternEvent } from "@insightaxis/patterns";
import { CANDLE_LABEL, CHART_LABEL } from "@/lib/chart-engine/patterns-layers";

export interface EwRow {
  degree: DegreeId;
  top: Candidate | null;
  /** Candidates in the latest snapshot of this degree (before invalidations). */
  alternatives: number;
}

export interface PatternView {
  counts: Record<Layer, number>;
  recent: PatternEvent[];
  elliott: EwRow[];
}

const time = new Intl.DateTimeFormat(undefined, { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function describe(e: PatternEvent, fmt: (p: number) => string): { name: string; detail: string } {
  switch (e.layer) {
    case "structure":
      return { name: `${e.kind} ${e.dir}`, detail: `close beyond ${fmt(e.level)}` };
    case "sweep":
      return { name: `${e.touches >= 2 ? "Equal " : ""}${e.side === "high" ? "highs" : "lows"} swept`, detail: `level ${fmt(e.level)}, wick to ${fmt(e.extreme)}, closed back in ${e.bars} bar${e.bars === 1 ? "" : "s"}` };
    case "zone":
      return { name: `${e.zone.side === "demand" ? "Demand" : "Supply"} zone ${e.kind.replace("zone-", "")}`, detail: `${fmt(e.zone.bottom)} to ${fmt(e.zone.top)}` };
    case "candle":
      return { name: `${CANDLE_LABEL[e.kind] ?? e.kind} (${e.dir})`, detail: `${e.bars} bar${e.bars === 1 ? "" : "s"} · candle strength ${e.strength}/100 (body share of range)` };
    case "chart":
      return { name: `${CHART_LABEL[e.kind] ?? e.kind} (${e.dir})`, detail: `broke ${fmt(e.level)}, target ${fmt(e.target)} · pattern quality ${e.quality}/100 (descriptive)` };
    case "swing":
      return { name: `Swing ${e.swing.kind}`, detail: fmt(e.swing.price) };
  }
}

/** Text list of what the pattern engines found: a readable alternative to the overlays. */
export function PatternList({ view, fmt }: { view: PatternView; fmt?: (p: number) => string }) {
  const f = fmt ?? ((p: number) => p.toLocaleString("en-US", { maximumFractionDigits: 6 }));
  const c = view.counts;
  return (
    <div className="pattern-list" role="region" aria-label="Detected structure and patterns" data-testid="pattern-list">
      <div className="pattern-counts">
        <span>swings <b>{c.swing}</b></span>
        <span>BOS/CHoCH <b>{c.structure}</b></span>
        <span>sweeps <b>{c.sweep}</b></span>
        <span>zone events <b>{c.zone}</b></span>
        <span>candle patterns <b>{c.candle}</b></span>
        <span>chart patterns <b>{c.chart}</b></span>
      </div>
      {view.elliott.length > 0 ? (
        <div className="ew-list" data-testid="ew-list">
          {view.elliott.map((r) => (
            <EwCandidate key={r.degree} row={r} fmt={f} />
          ))}
        </div>
      ) : null}
      {view.recent.length === 0 ? (
        <p className="pattern-empty">Nothing detected yet in the layers that are on.</p>
      ) : (
        <ol tabIndex={0} aria-label="Recent pattern events">
          {view.recent.map((e) => {
            const d = describe(e, f);
            return (
              <li key={e.id}>
                <time>{time.format(new Date(e.t))}</time> <b>{d.name}</b> <span>{d.detail}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function EwCandidate({ row, fmt }: { row: EwRow; fmt: (p: number) => string }) {
  const c = row.top;
  if (!c) {
    return (
      <p className="pattern-empty">
        <b>{row.degree}</b>: no labeling passes every hard rule yet.
      </p>
    );
  }
  const next = c.status === "developing" ? ` Next: wave ${c.type === "impulse" ? (c.points.length === 4 ? "4" : "5") : "C"}.` : "";
  return (
    <details className="ew-candidate">
      <summary>
        <b>{row.degree}</b>: {c.type} {c.dir === "up" ? "up" : "down"}, waves {c.waves} ({c.status}), score <b>{c.score.toFixed(2)}</b>, {row.alternatives - 1} other candidate
        {row.alternatives - 1 === 1 ? "" : "s"}. Invalid on a close {c.invalidation.side} {fmt(c.invalidation.price)} ({c.invalidation.reason}).{next}
      </summary>
      <table>
        <caption>Why: every rule the engine checked, with the number it used</caption>
        <thead>
          <tr>
            <th>Rule</th>
            <th>Kind</th>
            <th>Value</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {c.rules.map((r) => (
            <tr key={r.id}>
              <td>{r.label}</td>
              <td>{r.kind}</td>
              <td>{r.value.toFixed(3)}</td>
              <td>{r.kind === "hard" ? (r.pass ? "holds" : "fails") : `${r.score.toFixed(2)} x ${r.weight}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {c.targets.length > 0 ? (
        <p>
          Targets: {c.targets.map((t) => `${t.label} ${fmt(t.price)}`).join(" · ")}
        </p>
      ) : null}
      <p>
        Points: {c.points.map((p) => `${p.label} ${fmt(p.price)}`).join(" · ")}
      </p>
    </details>
  );
}
