import type { Bar } from "@insightaxis/indicators";
import { PatternSuite, type PatternEvent } from "../src";

export const MIN = 60_000;

/**
 * Closes that run in straight lines through the given (bar index, price) vertices. Every bar opens at the
 * previous close and has a wick of `w` beyond its body on both sides, so a vertex at a high is the pivot high
 * (high = close + w) and a vertex at a low is the pivot low (low = close - w). True range on a leg of step s is
 * s + 2w, so ATR settles near s + 0.5 with the default wick.
 */
export function zig(vertices: readonly (readonly [number, number])[], w = 0.25): Bar[] {
  const out: Bar[] = [];
  const first = vertices[0] as readonly [number, number];
  let prev = first[1];
  let idx = 0;
  const push = (c: number): void => {
    const o = prev;
    out.push({ t: idx * MIN, o, h: Math.max(o, c) + w, l: Math.min(o, c) - w, c, v: 1, closed: true });
    prev = c;
    idx++;
  };
  push(first[1]);
  for (let k = 1; k < vertices.length; k++) {
    const [i0, p0] = vertices[k - 1] as readonly [number, number];
    const [i1, p1] = vertices[k] as readonly [number, number];
    for (let i = i0 + 1; i <= i1; i++) push(p0 + ((p1 - p0) * (i - i0)) / (i1 - i0));
  }
  return out;
}

/** The same market seen upside down: price' = pivot - price, highs and lows swapped. */
export function mirror(bars: readonly Bar[], pivot = 220): Bar[] {
  return bars.map((b) => ({ ...b, o: pivot - b.o, c: pivot - b.c, h: pivot - b.l, l: pivot - b.h }));
}

export function run(bars: readonly Bar[]): PatternEvent[] {
  return new PatternSuite().load(bars);
}

export function of<K extends PatternEvent["layer"]>(events: readonly PatternEvent[], layer: K): Extract<PatternEvent, { layer: K }>[] {
  return events.filter((e): e is Extract<PatternEvent, { layer: K }> => e.layer === layer);
}

/** A bar from explicit OHLC. */
export const bar = (i: number, o: number, h: number, l: number, c: number): Bar => ({ t: i * MIN, o, h, l, c, v: 1, closed: true });

/** Deterministic random-walk bars on a 1/64 grid, so mirroring is exact in binary floating point. */
export function walk(n: number, seed = 11, start = 100): Bar[] {
  let s = seed >>> 0;
  const rand = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const q = (x: number): number => Math.round(x * 64) / 64;
  const out: Bar[] = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    // Slow regime changes make trends, ranges and reversals.
    const drift = Math.sin(i / 90) * 0.35;
    const o = q(p + (rand() - 0.5) * 0.4);
    const c = q(o + drift + (rand() - 0.5) * 2.4);
    const h = q(Math.max(o, c) + rand() * 0.9);
    const l = q(Math.min(o, c) - rand() * 0.9);
    out.push({ t: i * MIN, o, h, l, c, v: 1, closed: true });
    p = c;
  }
  return out;
}
