import type { Layer, PatternEvent, Zone, ZoneEvent } from "./types";

export interface ZoneState {
  zone: Zone;
  touches: number;
  /** Time the zone was used up, or null while it is open. */
  mitigatedT: number | null;
  /** Time of the first test, or null. */
  testedT: number | null;
}

/**
 * Client-side store of pattern events. Events arrive in time order. It keeps them per layer and derives the
 * current state of every zone from its created / tested / mitigated events, so the worker only ever sends
 * new events and the chart never has to ask for a recomputation.
 */
export class PatternBook {
  private byLayer = new Map<Layer, PatternEvent[]>();
  private zones = new Map<string, ZoneState>();
  private seen = new Set<string>();

  clear(): void {
    this.byLayer.clear();
    this.zones.clear();
    this.seen.clear();
  }

  /** Add events; an id that was already added is ignored (replays after a reconnect are harmless). */
  add(events: readonly PatternEvent[]): void {
    for (const e of events) {
      if (this.seen.has(e.id)) continue;
      this.seen.add(e.id);
      let list = this.byLayer.get(e.layer);
      if (!list) this.byLayer.set(e.layer, (list = []));
      list.push(e);
      if (e.layer === "zone") this.applyZone(e);
    }
  }

  layer<T extends PatternEvent = PatternEvent>(layer: Layer): readonly T[] {
    return (this.byLayer.get(layer) ?? []) as unknown as readonly T[];
  }

  /** Events of a layer whose time is within [t0, t1] (binary search; events are in time order). */
  between<T extends PatternEvent = PatternEvent>(layer: Layer, t0: number, t1: number): T[] {
    const list = this.layer<T>(layer);
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((list[mid] as T).t < t0) lo = mid + 1;
      else hi = mid;
    }
    const out: T[] = [];
    for (let i = lo; i < list.length && (list[i] as T).t <= t1; i++) out.push(list[i] as T);
    return out;
  }

  zoneStates(): IterableIterator<ZoneState> {
    return this.zones.values();
  }

  counts(): Record<Layer, number> {
    const c: Record<Layer, number> = { swing: 0, structure: 0, sweep: 0, zone: 0, candle: 0, chart: 0 };
    for (const [k, v] of this.byLayer) c[k] = v.length;
    return c;
  }

  /** The last `n` events across the given layers, newest first. */
  recent(layers: readonly Layer[], n: number): PatternEvent[] {
    const all: PatternEvent[] = [];
    for (const l of layers) {
      const list = this.byLayer.get(l) ?? [];
      for (let i = Math.max(0, list.length - n); i < list.length; i++) all.push(list[i] as PatternEvent);
    }
    return all.sort((a, b) => b.t - a.t).slice(0, n);
  }

  private applyZone(e: ZoneEvent): void {
    let st = this.zones.get(e.zone.id);
    if (!st) this.zones.set(e.zone.id, (st = { zone: e.zone, touches: 0, mitigatedT: null, testedT: null }));
    st.touches = Math.max(st.touches, e.touches);
    if (e.kind === "zone-tested") st.testedT = e.t;
    if (e.kind === "zone-mitigated") st.mitigatedT = e.t;
  }
}
