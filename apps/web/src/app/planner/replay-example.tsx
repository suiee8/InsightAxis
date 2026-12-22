"use client";

import { useState } from "react";
import type { SampleRead } from "@/server/planner-example";

function CandleWindow({ bars }: Pick<SampleRead, "bars">) {
  const low = Math.min(...bars.map(bar => bar.l));
  const high = Math.max(...bars.map(bar => bar.h));
  const y = (price: number) => 154 - (price - low) * 144 / (high - low);
  return <svg viewBox="0 0 576 164" role="img" aria-label={`Last ${bars.length} daily candles, range ${low} to ${high}`}>
    {[10, 46, 82, 118, 154].map(row =>
      <path key={row} stroke="var(--line)" strokeDasharray="3 5" d={`M0 ${row}h576`} />)}
    {bars.map(({ t, o, c, h, l }, i) => {
      const x = i * 12 + 6;
      const color = c >= o ? "var(--up)" : "var(--down)";
      return <g key={t}>
        <line x1={x} x2={x} y1={y(h)} y2={y(l)} stroke={color} />
        <rect x={x - 4} width="8" y={y(Math.max(o, c))} height={Math.max(1, Math.abs(y(c) - y(o)))} fill={color} />
      </g>;
    })}
  </svg>;
}

export function ReplayExample({ reads }: { reads: SampleRead[] }) {
  const [index, setIndex] = useState(0);
  const read = reads[index]!;
  const last = read.bars.at(-1)!;
  return <section className="evidence-panel planner-example" aria-label="Synthetic replay">
    <header>
      <h2>One candle later</h2>
      <span>Synthetic BTC/USDT · Daily · Engine only</span>
    </header>
    <div className="example-columns">
      <figure>
        <CandleWindow bars={read.bars} />
        <figcaption>Last {read.bars.length} candles · Close {last.c.toFixed(2)} USDT</figcaption>
      </figure>
      <div>
        <div role="group" aria-label="Replay through candle">
          {reads.map(({ count }, i) => <button key={count} type="button" className="button"
            aria-pressed={index === i} onClick={() => setIndex(i)}>Candle {count}</button>)}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h3>{read.biasLabel}</h3>
          <p>{read.summary}</p>
        </div>
      </div>
    </div>
  </section>;
}
