"use client";

import { useState } from "react";
import { TOOL_LABEL, fibRetracement, measure, openR, positionSize, positionStats, type Drawing } from "@/lib/drawings/model";
import { formatSpan } from "@/lib/drawings/primitive";

const signed = (x: number, digits = 2): string => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(digits)}`;

/** Details of the selected drawing: position R:R and size, measurements, fib range. */
export function DrawingInfo({
  drawing,
  last,
  tfMs,
  fmt,
  onRemove,
}: {
  drawing: Drawing;
  last: number | null;
  tfMs: number;
  fmt(p: number): string;
  onRemove(): void;
}) {
  const [risk, setRisk] = useState("100");
  let body: React.ReactNode = null;
  if (drawing.kind === "position") {
    const s = positionStats(drawing);
    if (s) {
      const amount = Number(risk);
      const size = Number.isFinite(amount) && amount > 0 ? positionSize(s, amount) : Number.NaN;
      body = (
        <>
          <span>
            <b>{s.side === "long" ? "Long" : "Short"}</b> · R:R <b>{Number.isFinite(s.rr) ? s.rr.toFixed(2) : "—"}</b>
            {s.valid ? null : <b> · stop is on the wrong side of the entry</b>}
          </span>
          <span>
            entry <b>{fmt(s.entry)}</b> · target <b>{fmt(s.target)}</b> ({signed(s.side === "long" ? s.rewardPct : -s.rewardPct)}%) · stop <b>{fmt(s.stop)}</b> (
            {signed(s.side === "long" ? -s.riskPct : s.riskPct)}%)
          </span>
          {last !== null && s.valid ? (
            <span>
              open <b>{signed(openR(s, last))}R</b> at {fmt(last)}
            </span>
          ) : null}
          <label className="risk">
            risk
            <input type="number" min="0" step="any" value={risk} onChange={(e) => setRisk(e.target.value)} aria-label="Risk amount in quote currency" />
            <span>
              size <b>{Number.isFinite(size) ? size.toLocaleString("en-US", { maximumSignificantDigits: 6 }) : "—"}</b> units
            </span>
          </label>
        </>
      );
    }
  } else if (drawing.kind === "measure") {
    const [a, b] = drawing.pts;
    if (a && b) {
      const r = measure(a, b, tfMs);
      body = (
        <span>
          <b>{r.dPrice >= 0 ? "+" : "−"}{fmt(Math.abs(r.dPrice))}</b> ({signed(r.pct)}%) · {r.bars} bars · {formatSpan(r.ms)}
        </span>
      );
    }
  } else if (drawing.kind === "fib") {
    const [a, b] = drawing.pts;
    if (a && b) {
      const lv = fibRetracement(a, b).filter((l) => l.level === 0.382 || l.level === 0.5 || l.level === 0.618);
      body = (
        <span>
          {fmt(a.p)} → {fmt(b.p)} · {lv.map((l) => `${l.level} = ${fmt(l.price)}`).join(" · ")}
        </span>
      );
    }
  } else if (drawing.pts[0]) {
    body = <span>{drawing.pts.map((q) => fmt(q.p)).join(" → ")}</span>;
  }
  return (
    <div className="draw-info" role="status" aria-live="polite" data-testid="drawing-info">
      <b>{TOOL_LABEL[drawing.kind]}</b>
      {body}
      <button type="button" onClick={onRemove} className="link">
        Delete
      </button>
    </div>
  );
}
