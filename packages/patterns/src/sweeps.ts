import type { Series, SweepEvent, Swing } from "./types";

export interface SweepParams {
  /** Swings closer than this many ATR to an open pool join it (equal highs / equal lows). */
  equalAtr: number;
  /** The wick must go at least this many ATR beyond the level. */
  minPenetrationAtr: number;
  /** The close must come back inside within this many bars, counting the piercing bar. */
  reclaimBars: number;
  /** A pool older than this many bars is dropped. */
  maxAge: number;
}

export const DEFAULT_SWEEPS: SweepParams = { equalAtr: 0.1, minPenetrationAtr: 0.05, reclaimBars: 3, maxAge: 300 };

interface Pool {
  side: "high" | "low";
  level: number;
  t: number;
  index: number;
  touches: number;
  /** Bar index of the first piercing bar, or -1 while the level is intact. */
  pierced: number;
  extreme: number;
}

/**
 * Liquidity sweeps. Every confirmed swing high or low is a pool of resting orders. Two or more swings at
 * nearly the same price (within `equalAtr`) form one pool of equal highs or equal lows. A sweep is a bar
 * that trades through the pool by at least `minPenetrationAtr` and a bar that closes back on the inside
 * within `reclaimBars` bars. It is reported on that closing bar, so there is no lookahead. A pool whose
 * level is not reclaimed in time is used up (it was a breakout, not a sweep).
 */
export class LiquiditySweeps {
  private pools: Pool[] = [];

  constructor(readonly params: SweepParams = DEFAULT_SWEEPS) {}

  /** Call once per closed bar with the swings confirmed by that bar. */
  next(s: Series, confirmed: readonly Swing[]): SweepEvent[] {
    const i = s.length - 1;
    const atr = s.atr[i] as number;
    if (Number.isNaN(atr)) return [];
    for (const sw of confirmed) this.add(sw, atr);
    const { minPenetrationAtr, reclaimBars, maxAge } = this.params;
    const h = s.h[i] as number;
    const l = s.l[i] as number;
    const c = s.c[i] as number;
    const out: SweepEvent[] = [];
    const keep: Pool[] = [];
    for (const p of this.pools) {
      if (i - p.index > maxAge) continue;
      const beyond = p.side === "high" ? h > p.level : l < p.level;
      if (beyond) {
        if (p.pierced < 0) p.pierced = i;
        p.extreme = p.side === "high" ? Math.max(p.extreme, h) : Math.min(p.extreme, l);
      }
      if (p.pierced >= 0) {
        const inside = p.side === "high" ? c <= p.level : c >= p.level;
        const penetration = Math.abs(p.extreme - p.level);
        if (inside) {
          if (penetration >= minPenetrationAtr * atr) {
            out.push({
              id: `sweep:${p.side}:${p.t}:${s.t[i]}`,
              layer: "sweep",
              kind: "sweep",
              side: p.side,
              level: p.level,
              poolT: p.t,
              touches: p.touches,
              extreme: p.extreme,
              penetration,
              penetrationAtr: penetration / atr,
              bars: i - p.pierced + 1,
              index: i,
              t: s.t[i] as number,
            });
          }
          continue; // used up either way
        }
        if (i - p.pierced + 1 >= reclaimBars) continue; // not reclaimed in time: a breakout
      }
      keep.push(p);
    }
    this.pools = keep;
    return out;
  }

  private add(sw: Swing, atr: number): void {
    const tol = this.params.equalAtr * atr;
    for (const p of this.pools) {
      if (p.side === sw.kind && p.pierced < 0 && Math.abs(p.level - sw.price) <= tol) {
        p.touches++;
        p.level = sw.kind === "high" ? Math.max(p.level, sw.price) : Math.min(p.level, sw.price);
        return;
      }
    }
    this.pools.push({ side: sw.kind, level: sw.price, t: sw.t, index: sw.index, touches: 1, pierced: -1, extreme: sw.price });
  }
}
