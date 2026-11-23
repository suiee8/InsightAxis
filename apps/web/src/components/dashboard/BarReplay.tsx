"use client";

import { specsFor } from "@insightaxis/indicators";
import { useEffect, useRef, useState } from "react";
import { createLightweightEngine, type LightweightEngine } from "@/lib/chart-engine/lightweight";
import { useDashboard } from "@/lib/dashboard-store";
import { getMarketClient, type SnapshotMsg } from "@/lib/market/client";
import type { StreamRef } from "@/lib/market/types";

function closedHistory(snapshot: SnapshotMsg) {
  const indices = Array.from(snapshot.bars.closed.keys()).filter((i) => snapshot.bars.closed[i]).slice(-2000);
  const column = (values: Float64Array) => Float64Array.from(indices, (i) => values[i] as number);
  const { t, o, h, l, c, v } = snapshot.bars;
  return {
    ...snapshot,
    bars: {
      t: column(t), o: column(o), h: column(h), l: column(l), c: column(c), v: column(v),
      closed: new Uint8Array(indices.length).fill(1),
    },
    ind: snapshot.ind.map(column),
  };
}

function showPrefix(engine: LightweightEngine, snapshot: SnapshotMsg, ref: StreamRef, end: number) {
  const { t, o, h, l, c, v, closed } = snapshot.bars;
  const slice = (values: Float64Array) => values.subarray(0, end + 1);
  engine.setSnapshot({
    symbol: ref.symbol, timeframe: ref.tf,
    bars: { t: slice(t), o: slice(o), h: slice(h), l: slice(l), c: slice(c), v: slice(v), closed: closed.subarray(0, end + 1) },
    meta: snapshot.meta, columns: snapshot.columns, ind: snapshot.ind.map(slice),
    precision: snapshot.instrument.price_precision ?? null,
  });
}

export function BarReplay({ venue, symbol, tf }: StreamRef) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<LightweightEngine>(null);
  const [history, setHistory] = useState<SnapshotMsg | null>(null);
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState("");
  const ref = { venue, symbol, tf };

  useEffect(() => {
    if (!host.current) return;
    const { style, colorMode, scaleMode, indicators } = useDashboard.getState();
    const chart = createLightweightEngine(host.current, { style, colorMode, scaleMode });
    engine.current = chart;
    let initialized = false;
    const close = getMarketClient().open({ venue, symbol, tf }, specsFor(indicators), 2000, {
      onSnapshot: (snapshot) => {
        if (initialized) return;
        const data = closedHistory(snapshot);
        if (data.bars.t.length < 2) {
          setError("Replay needs at least two closed candles.");
          return;
        }
        initialized = true;
        const start = Math.max(0, data.bars.t.length - 61);
        showPrefix(chart, data, { venue, symbol, tf }, start);
        setCursor(start);
        setHistory(data);
        setError("");
      },
      onUpdates: () => {},
      onHistoryError: (failure) => { if (!initialized) setError(failure.message); },
    });
    return () => {
      close();
      chart.destroy();
      engine.current = null;
    };
  }, [venue, symbol, tf]);

  const move = (next: number) => {
    if (!history || !engine.current || next < 0 || next >= history.bars.t.length) return;
    const chart = engine.current;
    if (next === cursor + 1) {
      const { t, o, h, l, c, v } = history.bars;
      chart.applyUpdates([{
        bar: { t: t[next]!, o: o[next]!, h: h[next]!, l: l[next]!, c: c[next]!, v: v[next]!, closed: true },
        ind: history.ind.map((column) => column[next]!),
      }]);
    } else {
      showPrefix(chart, history, ref, next);
    }
    setCursor(next);
  };
  return (
    <section className="panel chart-panel" aria-label="Bar replay chart">
      <div className="chart-toolbar replay-toolbar">
        {history ? (
          <>
            <button type="button" className="ai-btn" disabled={cursor === 0} onClick={() => move(cursor - 1)}>Previous bar</button>
            <button type="button" className="ai-btn" disabled={cursor === history.bars.t.length - 1} onClick={() => move(cursor + 1)}>Next bar</button>
            <input type="range" min={0} max={history.bars.t.length - 1} value={cursor} onChange={(event) => move(event.currentTarget.valueAsNumber)} aria-label="Replay position" />
            <output aria-label="Replayed bar time">{new Date(history.bars.t[cursor]!).toISOString().replace("T", " ").slice(0, 16)} UTC</output>
          </>
        ) : <p role="status">{error || "Loading closed candles…"}</p>}
      </div>
      <div className="chart-host" ref={host} />
    </section>
  );
}
