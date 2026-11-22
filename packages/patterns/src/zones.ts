import type { Series, Zone, ZoneEvent } from "./types";

export interface ZoneParams {
  /** Impulse: up to this many consecutive same-direction bars. */
  maxImpulseBars: number;
  /** The impulse must move at least this many ATR from its first open to its latest close. */
  impulseAtr: number;
  /** Each impulse bar's body must be at least this fraction of its range. */
  impulseBody: number;
  /** Base: 1 to this many bars right before the impulse. */
  maxBaseBars: number;
  /** Each base bar's range must be at most this many ATR. */
  baseRangeAtr: number;
  /** Zones kept at once (oldest dropped without an event). */
  maxActive: number;
}

export const DEFAULT_ZONES: ZoneParams = { maxImpulseBars: 3, impulseAtr: 2, impulseBody: 0.5, maxBaseBars: 3, baseRangeAtr: 1, maxActive: 30 };

interface Active {
  zone: Zone;
  touches: number;
}

/**
 * Supply and demand zones.
 *
 * Demand: a base of 1 to `maxBaseBars` small bars followed by a bullish impulse, i.e. up to `maxImpulseBars`
 * strong bullish bars that move price at least `impulseAtr` ATR. The zone runs from the lowest low of the base
 * to the highest body top (max of open and close) of the base. Supply is the mirror image.
 * The zone is created on the bar that completes the displacement (never earlier), then tracked:
 *   zone-tested     the first time later price trades back into the zone and closes outside it,
 *   zone-mitigated  a close beyond the far edge (below a demand zone, above a supply zone): the zone is used up.
 * One impulse creates one zone: further bars of the same run do not create more.
 */
export class SupplyDemand {
  private active: Active[] = [];
  private runSide: "demand" | "supply" | null = null;

  constructor(readonly params: ZoneParams = DEFAULT_ZONES) {}

  next(s: Series): ZoneEvent[] {
    const i = s.length - 1;
    const out: ZoneEvent[] = [];
    this.track(s, i, out);
    const o = s.o[i] as number;
    const c = s.c[i] as number;
    const side = c > o ? "demand" : c < o ? "supply" : null;
    if (side !== this.runSide) this.runSide = null; // the run was broken by a bar of the other colour or a doji
    if (side && this.runSide === null) {
      const z = this.detect(s, i, side);
      if (z) {
        this.runSide = side; // wait for the run to end before looking for another zone
        this.active.push({ zone: z, touches: 0 });
        if (this.active.length > this.params.maxActive) this.active.shift();
        out.push(event("zone-created", z, i, s, 0));
      }
    }
    return out;
  }

  /** Zones that are still open (not mitigated). */
  get open(): readonly Zone[] {
    return this.active.map((a) => a.zone);
  }

  private detect(s: Series, i: number, side: "demand" | "supply"): Zone | null {
    const p = this.params;
    const up = side === "demand";
    // Try runs of 1..maxImpulseBars same-colour strong bars ending at i; the shortest that qualifies wins.
    for (let k = 1; k <= p.maxImpulseBars; k++) {
      const start = i - k + 1;
      if (start < 1) return null;
      const o = s.o[start] as number;
      const c = s.c[start] as number;
      const range = (s.h[start] as number) - (s.l[start] as number);
      if (!(up ? c > o : c < o) || range <= 0 || Math.abs(c - o) < p.impulseBody * range) return null; // run cannot be extended
      const bs = start - 1;
      const atr = s.atr[bs] as number;
      if (Number.isNaN(atr)) continue;
      const disp = up ? (s.c[i] as number) - o : o - (s.c[i] as number);
      if (disp < p.impulseAtr * atr) continue;
      const base = this.base(s, bs, atr);
      if (base) return this.zone(s, side, base.first, bs, start, i, disp / atr);
    }
    return null;
  }
  private base(s: Series, last: number, atr: number): { first: number } | null {
    let first = last;
    for (let j = last; j >= 0 && last - j + 1 <= this.params.maxBaseBars; j--) {
      if ((s.h[j] as number) - (s.l[j] as number) > this.params.baseRangeAtr * atr) break;
      first = j;
    }
    // At least the last base bar must qualify.
    if ((s.h[last] as number) - (s.l[last] as number) > this.params.baseRangeAtr * atr) return null;
    return { first };
  }

  private zone(s: Series, side: "demand" | "supply", first: number, last: number, start: number, i: number, impulseAtr: number): Zone | null {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    let bodyTop = Number.NEGATIVE_INFINITY;
    let bodyBottom = Number.POSITIVE_INFINITY;
    for (let j = first; j <= last; j++) {
      low = Math.min(low, s.l[j] as number);
      high = Math.max(high, s.h[j] as number);
      bodyTop = Math.max(bodyTop, Math.max(s.o[j] as number, s.c[j] as number));
      bodyBottom = Math.min(bodyBottom, Math.min(s.o[j] as number, s.c[j] as number));
    }
    const top = side === "demand" ? bodyTop : high;
    const bottom = side === "demand" ? low : bodyBottom;
    if (!(top > bottom)) return null;
    return {
      id: `zone:${side}:${s.t[first]}`,
      side,
      t0: s.t[first] as number,
      t1: s.t[last] as number,
      top,
      bottom,
      createdIndex: i,
      createdT: s.t[i] as number,
      baseBars: last - first + 1,
      impulseBars: i - start + 1,
      impulseAtr,
    };
  }

  private track(s: Series, i: number, out: ZoneEvent[]): void {
    const h = s.h[i] as number;
    const l = s.l[i] as number;
    const c = s.c[i] as number;
    const keep: Active[] = [];
    for (const a of this.active) {
      const z = a.zone;
      if (i <= z.createdIndex) {
        keep.push(a);
        continue;
      }
      const demand = z.side === "demand";
      const mitigated = demand ? c < z.bottom : c > z.top;
      if (mitigated) {
        out.push(event("zone-mitigated", z, i, s, a.touches));
        continue;
      }
      const entered = demand ? l <= z.top : h >= z.bottom;
      if (entered) {
        a.touches++;
        if (a.touches === 1) out.push(event("zone-tested", z, i, s, a.touches));
      }
      keep.push(a);
    }
    this.active = keep;
  }
}

function event(kind: ZoneEvent["kind"], zone: Zone, i: number, s: Series, touches: number): ZoneEvent {
  return { id: `${kind}:${zone.id}:${s.t[i]}`, layer: "zone", kind, zone, touches, index: i, t: s.t[i] as number };
}
