import type { CandlestickData, UTCTimestamp } from "lightweight-charts";
import type { BarUpdate, SnapshotBars } from "@/lib/market/types";

type Candle = CandlestickData<UTCTimestamp>;

function candle(t: number, open: number, high: number, low: number, close: number): Candle {
  return { time: (t / 1000) as UTCTimestamp, open, high, low, close };
}

/** Each panel owns its cursor. The displayed quote is always the last candle drawn. */
export function gridCandles(series: { setData(data: Candle[]): void; update(data: Candle): void }, quote: (price: number) => void) {
  let latest = -Infinity;
  return {
    load(bars: SnapshotBars) {
      const data = Array.from(bars.t, (t, i) => candle(t, bars.o[i]!, bars.h[i]!, bars.l[i]!, bars.c[i]!));
      const last = data.at(-1);
      if (!last) return;
      series.setData(data);
      latest = last.time;
      quote(last.close);
    },
    apply(updates: BarUpdate[]) {
      let close: number | undefined;
      for (const { bar } of updates) {
        const next = candle(bar.t, bar.o, bar.h, bar.l, bar.c);
        if (next.time < latest) continue;
        series.update(next);
        latest = next.time;
        close = next.close;
      }
      if (close !== undefined) quote(close);
    },
  };
}
