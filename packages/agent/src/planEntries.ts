import { Atr, type Bar } from "@insightaxis/indicators";
import { SwingDetector, type Series } from "@insightaxis/patterns";

export function entryGrid(bars: readonly Bar[]) {
  const detector = new SwingDetector();
  const atr = new Atr(14);
  const s: Series = { t: [], o: [], h: [], l: [], c: [], v: [], atr: [], get length() { return this.t.length; } };
  for (const b of bars) {
    s.t.push(b.t); s.o.push(b.o); s.h.push(b.h); s.l.push(b.l); s.c.push(b.c); s.v.push(b.v);
    s.atr.push(atr.next(b) ?? NaN);
    detector.next(s);
  }
  const swings = detector.swings.filter(p => p.index >= bars.length - 100);
  const dominant = swings.flatMap((end, i) => {
    const start = swings[i - 1];
    return start && start.kind !== end.kind && start.index < end.index
      ? [{ start, end, range: Math.abs(end.price - start.price) }] : [];
  }).sort((a,b) => b.range - a.range || b.end.confirmedT - a.end.confirmedT)[0];
  const close = bars.at(-1)!.c;
  const at = (q: number) => dominant ? dominant.end.price + (dominant.start.price - dominant.end.price)*q : NaN;
  const entries = (["long","short"] as const).flatMap(side => {
    const sign = side === "long" ? 1 : -1;
    return [...new Set([.382,.5,.618].map(at).filter(x => x > 0 && (close-x)*sign > 0))]
      .sort((a,b) => a-b).map(entry => ({ side, entry, kind: "limit" as "limit" | "market" }))
      .concat([{ side, entry: close, kind: "market" }]);
  });
  return { swings, dominant, at, entries, atr: s.atr.at(-1)! };
}
