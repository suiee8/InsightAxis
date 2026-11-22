"use client";

import type { Layer, PatternEvent } from "@insightaxis/patterns";
import { CANDLE_LABEL, CHART_LABEL } from "@/lib/chart-engine/patterns-layers";

export interface PatternView {
  counts: Record<Layer, number>;
  recent: PatternEvent[];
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
      return { name: `${CANDLE_LABEL[e.kind] ?? e.kind} (${e.dir})`, detail: `${e.bars} bar${e.bars === 1 ? "" : "s"}` };
    case "chart":
      return { name: `${CHART_LABEL[e.kind] ?? e.kind} (${e.dir})`, detail: `broke ${fmt(e.level)}, target ${fmt(e.target)}` };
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
      {view.recent.length === 0 ? (
        <p className="pattern-empty">Nothing detected yet in the layers that are on.</p>
      ) : (
        <ol>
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
