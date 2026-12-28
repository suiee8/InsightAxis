"use client";

import { PUBLIC_LIVE } from "@/lib/config";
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
  const [index, setIndex] = useState(PUBLIC_LIVE ? 1 : 0);
  const read = reads[index]!;
  const last = read.bars.at(-1)!;
  return <section className="evidence-panel planner-example" aria-label={PUBLIC_LIVE ? "Binance daily replay" : "Synthetic replay"}>
    <header>
      <h2>One candle later</h2>
      <span>{PUBLIC_LIVE ? "Binance" : "Synthetic"} BTC/USDT · Daily · Engine only</span>
    </header>
    <div className="example-columns">
      <figure>
        <CandleWindow bars={read.bars} />
        <figcaption>{new Date(last.t).toISOString().slice(0, 10)} UTC · Last {read.bars.length} candles · Close {last.c.toFixed(2)} USDT</figcaption>
      </figure>
      <div>
        <div role="group" aria-label="Replay through candle">
          {reads.map(({ count }, i) => <button key={count} type="button" className="button"
            aria-pressed={index === i} onClick={() => setIndex(i)}>{i === 0 ? "Previous close" : "Next close"} · Candle {count}</button>)}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h3>{read.biasLabel}</h3>
          <table className="replay-compare">
            <caption>Daily close comparison · USDT</caption>
            <thead><tr><th scope="col">Measure</th>{reads.map(r => <th scope="col" key={r.count} aria-current={r === read ? "true" : undefined}>{r.count}</th>)}</tr></thead>
            <tbody>{[
              ["Direction", ...reads.map(r => r.biasLabel)],
              ["Entry", ...reads.map(r => r.plan?.entry.toFixed(2) ?? "No entry")],
              ["Invalidation", ...reads.map(r => r.plan?.invalidation?.toFixed(2) ?? "None")],
              ["Stop", ...reads.map(r => r.plan?.stop.toFixed(2) ?? "No stop")],
              ["First target", ...reads.map(r => r.plan?.targets[0]?.toFixed(2) ?? "No target")],
            ].map(([label, ...values]) => <tr key={label}><th scope="row">{label}</th>
              {values.map((value, i) => <td key={reads[i]!.count} data-active={index === i}>{value}</td>)}</tr>)}</tbody>
          </table>
          <p>{read.summary}</p>
        </div>
      </div>
    </div>
  </section>;
}
