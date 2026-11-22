import { describe, expect, it } from "vitest";
import {
  Alma,
  Atr,
  Bollinger,
  CATALOG,
  Ema,
  IndicatorBank,
  Keltner,
  Macd,
  RsiDivergence,
  Sma,
  Supertrend,
  T3,
  Vwap,
  Zlema,
  almaLag,
  specId,
  specsFor,
  t3Lag,
  zlemaLag,
  smaLag,
  type Bar,
  type IndicatorSpec,
} from "../src";
import * as ref from "./reference";

const DAY = 86_400_000;

/** Realistic-ish bars: random-walk closes, wicks, volume, 1-minute spacing starting at a day boundary. */
function makeBars(n: number, seed = 5, start = 60_000): Bar[] {
  const c = ref.randomWalk(n + 1, seed, start);
  const w = ref.randomWalk(n, seed + 100, 1);
  return c.slice(1).map((close, i) => {
    const o = c[i] as number;
    const wick = 0.0005 + ((w[i] as number) % 0.001);
    return {
      t: 10 * DAY + i * 60_000,
      o,
      h: Math.max(o, close) * (1 + wick),
      l: Math.min(o, close) * (1 - wick),
      c: close,
      v: 1 + ((i * 37) % 50),
      closed: true,
    };
  });
}

const BARS = makeBars(5000);
const H = BARS.map((b) => b.h);
const L = BARS.map((b) => b.l);
const C = BARS.map((b) => b.c);
const T = BARS.map((b) => b.t);
const V = BARS.map((b) => b.v);
const nan = Number.NaN;
const TOL = 1e-9;

function expectSeries(name: string, got: (number | null)[], exp: number[], tol = TOL, minFraction = 0.9): void {
  expect(got.length).toBe(exp.length);
  let compared = 0;
  exp.forEach((e, i) => {
    const g = got[i] ?? nan;
    if (Number.isNaN(e)) expect(Number.isNaN(g), `${name}[${i}] should be warming up, got ${g}`).toBe(true);
    else {
      ref.expectClose(g, e, tol, `${name}[${i}]`);
      compared++;
    }
  });
  expect(compared, `${name}: too few slots compared`).toBeGreaterThan(exp.length * minFraction);
}

// ---- naive batch references (written from the definitions) --------------------------------------------------

function refTr(): number[] {
  return C.map((c, i) => (i === 0 ? nan : Math.max(H[i]! - L[i]!, Math.abs(H[i]! - C[i - 1]!), Math.abs(L[i]! - C[i - 1]!))));
}

function refAtr(n: number): number[] {
  const tr = refTr();
  const out = Array<number>(C.length).fill(nan);
  let s = 0;
  for (let i = 1; i <= n; i++) s += tr[i] as number;
  out[n] = s / n;
  for (let i = n + 1; i < C.length; i++) out[i] = ((out[i - 1] as number) * (n - 1) + (tr[i] as number)) / n;
  return out;
}

function refAlma(n: number, offset: number, sigma: number): number[] {
  const m = Math.floor(offset * (n - 1)); // the authors' (and TA-Lib's) convention
  const s = n / sigma;
  const w = Array.from({ length: n }, (_, i) => Math.exp(-((i - m) ** 2) / (2 * s * s)));
  const norm = w.reduce((a, b) => a + b, 0);
  return C.map((_, i) => (i < n - 1 ? nan : w.reduce((acc, wi, k) => acc + wi * (C[i - n + 1 + k] as number), 0) / norm));
}

function refZlema(n: number): number[] {
  const lag = Math.floor((n - 1) / 2);
  const z = C.map((c, i) => (i < lag ? nan : 2 * c - (C[i - lag] as number)));
  const tail = ref.ema(z.slice(lag), n);
  return [...Array<number>(lag).fill(nan), ...tail];
}

describe("low-lag moving averages vs naive references", () => {
  it("ALMA", () => {
    for (const [n, off, sig] of [
      [9, 0.85, 6],
      [21, 0.7, 4],
    ] as const) {
      const a = new Alma(n, off, sig);
      expectSeries(`ALMA(${n})`, C.map((c) => a.next(c)), refAlma(n, off, sig));
    }
  });

  it("ZLEMA", () => {
    for (const n of [5, 21, 50]) {
      const z = new Zlema(n);
      expectSeries(`ZLEMA(${n})`, C.map((c) => z.next(c)), refZlema(n));
    }
  });

  it("on a straight line each smoother trails by exactly its effective lag", () => {
    const slope = 0.5;
    const line = Array.from({ length: 600 }, (_, i) => 100 + slope * i);
    const z = new Zlema(21);
    const a = new Alma(9, 0.85, 6);
    const ema = new Ema(21);
    let zl = nan;
    let al = nan;
    let el = nan;
    line.forEach((x) => {
      zl = z.next(x) ?? zl;
      al = a.next(x) ?? al;
      el = ema.next(x) ?? el;
    });
    const last = line.at(-1) as number;
    expect(last - zl).toBeCloseTo(slope * zlemaLag(21), 6); // 0 bars: ZLEMA(21) cancels the EMA delay
    expect(last - al).toBeCloseTo(slope * almaLag(9, 0.85, 6), 6); // about 1.3 bars
    expect(last - el).toBeCloseTo(slope * 10, 6); // EMA(21) trails by 10 bars
  });
});

describe("volatility and trend vs naive references", () => {
  it("Keltner", () => {
    const k = new Keltner(20, 10, 2);
    const out = BARS.map((b) => k.next(b));
    const mid = ref.ema(C, 20);
    const atr = refAtr(10);
    expectSeries("Keltner.mid", out.map((v) => v?.mid ?? null), mid.map((m, i) => (Number.isNaN(atr[i] as number) ? nan : m)));
    expectSeries("Keltner.upper", out.map((v) => v?.upper ?? null), mid.map((m, i) => m + 2 * (atr[i] as number)));
    expectSeries("Keltner.lower", out.map((v) => v?.lower ?? null), mid.map((m, i) => m - 2 * (atr[i] as number)));
  });

  it("Bollinger %B, bandwidth and squeeze", () => {
    const n = 20;
    const lookback = 50;
    const bb = new Bollinger(n, 2, lookback);
    const out = BARS.map((b) => bb.next(b.c));
    const pct: number[] = [];
    const bw: number[] = [];
    const sq: number[] = [];
    C.forEach((c, i) => {
      if (i < n - 1) {
        pct.push(nan);
        bw.push(nan);
        sq.push(nan);
        return;
      }
      const win = C.slice(i - n + 1, i + 1);
      const mean = win.reduce((a, b) => a + b, 0) / n;
      const sd = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
      const u = mean + 2 * sd;
      const l = mean - 2 * sd;
      pct.push((c - l) / (u - l));
      bw.push((u - l) / mean);
      const prior = bw.slice(Math.max(0, i - lookback + 1), i).filter((x) => !Number.isNaN(x));
      sq.push(prior.length > 0 && (bw[i] as number) <= Math.min(...prior) ? 1 : 0);
    });
    expectSeries("%B", out.map((v) => v?.pctB ?? null), pct, 1e-8);
    expectSeries("bandwidth", out.map((v) => v?.bandwidth ?? null), bw, 1e-8);
    expectSeries("squeeze", out.map((v) => v?.squeeze ?? null), sq, 0);
    const flags = sq.filter((x) => x === 1).length;
    expect(flags).toBeGreaterThan(20); // the series does contain squeezes
    expect(flags).toBeLessThan(C.length / 3);
  });

  it("Supertrend", () => {
    const n = 10;
    const m = 3;
    const atr = refAtr(n);
    const up = Array<number>(C.length).fill(nan);
    const down = Array<number>(C.length).fill(nan);
    let fu = nan;
    let fl = nan;
    let dir = 1;
    let flips = 0;
    for (let i = n; i < C.length; i++) {
      const mid = (H[i]! + L[i]!) / 2;
      const bu = mid + m * (atr[i] as number);
      const bl = mid - m * (atr[i] as number);
      if (Number.isNaN(fu)) {
        fu = bu;
        fl = bl;
      } else {
        const pc = C[i - 1] as number;
        const nu = bu < fu || pc > fu ? bu : fu;
        const nl = bl > fl || pc < fl ? bl : fl;
        fu = nu;
        fl = nl;
        const was = dir;
        if (dir === -1 && C[i]! > fu) dir = 1;
        else if (dir === 1 && C[i]! < fl) dir = -1;
        if (dir !== was) flips++;
      }
      if (dir === 1) up[i] = fl;
      else down[i] = fu;
    }
    const s = new Supertrend(n, m);
    const out = BARS.map((b) => s.next(b));
    expectSeries("ST.up", out.map((v) => (v && !Number.isNaN(v.up) ? v.up : null)), up, TOL, 0.3);
    expectSeries("ST.down", out.map((v) => (v && !Number.isNaN(v.down) ? v.down : null)), down, TOL, 0.3);
    expect(flips).toBeGreaterThan(5);
  });

  it("Supertrend line is below price in an uptrend and above it in a downtrend", () => {
    const s = new Supertrend(10, 3);
    BARS.forEach((b) => {
      const v = s.next(b);
      if (!v) return;
      if (v.dir === 1) expect(v.up).toBeLessThan(b.c);
      else expect(v.down).toBeGreaterThan(b.c);
    });
  });
});

describe("volume and momentum add-ons", () => {
  it("session VWAP resets at each UTC day, anchored VWAP at its anchor", () => {
    const sessions = new Vwap({ kind: "session" });
    const out = BARS.map((b) => sessions.next(b));
    const exp = BARS.map((b, i) => {
      const day = Math.floor(T[i]! / DAY);
      let pv = 0;
      let vol = 0;
      for (let j = i; j >= 0 && Math.floor(T[j]! / DAY) === day; j--) {
        pv += ((H[j]! + L[j]! + C[j]!) / 3) * V[j]!;
        vol += V[j]!;
      }
      return vol > 0 ? pv / vol : nan;
    });
    expectSeries("VWAP", out, exp, 1e-9);
    expect(new Set(T.map((t) => Math.floor(t / DAY))).size).toBeGreaterThan(3); // the data crosses several sessions

    const anchor = T[1200] as number;
    const av = new Vwap({ kind: "anchored", anchor });
    const aout = BARS.map((b) => av.next(b));
    expect(aout.slice(0, 1200).every((v) => v === null)).toBe(true);
    let pv = 0;
    let vol = 0;
    BARS.slice(1200).forEach((b, k) => {
      pv += ((b.h + b.l + b.c) / 3) * b.v;
      vol += b.v;
      ref.expectClose(aout[1200 + k] as number, pv / vol, 1e-9, `AVWAP[${1200 + k}]`);
    });
  });

  it("MACD histogram slope", () => {
    const m = new Macd(12, 26, 9);
    const out = C.map((c) => m.next(c));
    const exp = ref.macd(C, 12, 26, 9).hist;
    out.forEach((v, i) => {
      const prev = exp[i - 1] as number;
      if (i === 0 || Number.isNaN(exp[i] as number) || Number.isNaN(prev)) {
        expect(v?.slope ?? null).toBeNull();
      } else ref.expectClose(v?.slope as number, (exp[i] as number) - prev, 1e-9, `slope[${i}]`);
    });
  });
});

// ---- RSI divergence ----------------------------------------------------------------------------------------------

/** Closes: rally, a violent drop to a low, a bounce, then a slow drift to a LOWER low with a higher RSI. */
function divergenceScenario(): Bar[] {
  const closes: number[] = [];
  for (let i = 0; i < 30; i++) closes.push(100 + i); // rally to 129
  for (let i = 1; i <= 8; i++) closes.push(129 - i * 5); // crash to 89
  for (let i = 1; i <= 12; i++) closes.push(89 + i * 3); // bounce to 125
  // A choppy grind (down 2.0, up 1.2) to a lower low: price falls but RSI stays well above the crash low.
  let p = 125;
  for (let i = 0; i < 46; i++) {
    p -= 2;
    closes.push(p);
    p += 1.2;
    closes.push(p);
  }
  closes.push((p -= 2)); // final low, about 88
  for (let i = 1; i <= 15; i++) closes.push(p + i * 2); // recovery confirms the pivot
  return closes.map((c, i) => ({ t: i * 60_000, o: c, h: c + 0.4, l: c - 0.4, c, v: 1, closed: true }));
}

describe("RSI divergence", () => {
  it("flags a regular bullish divergence when the pivot is confirmed, and never earlier", () => {
    const bars = divergenceScenario();
    const d = new RsiDivergence(14, 5, 5, 120);
    const out = bars.map((b) => d.next(b));
    const hits = out.map((v, i) => [i, v] as const).filter(([, v]) => v.signal !== 0);
    expect(hits).toHaveLength(1);
    const [i, v] = hits[0] as [number, { signal: number; pivotBack: number }];
    expect(v.signal).toBe(1);
    expect(v.pivotBack).toBe(5);
    // The second low is the minimum low of the grind; the signal comes exactly 5 bars later.
    const lows = bars.map((b) => b.l);
    const secondLow = lows.indexOf(Math.min(...lows.slice(50)));
    expect(i).toBe(secondLow + 5);
    // Values already reported do not change when more bars arrive (no repaint).
    const d2 = new RsiDivergence(14, 5, 5, 120);
    const early = bars.slice(0, i + 1).map((b) => d2.next(b));
    expect(early.map((x) => x.signal)).toEqual(out.slice(0, i + 1).map((x) => x.signal));
  });

  it("flags the mirrored series as a bearish divergence at the same bar", () => {
    const bars = divergenceScenario().map((b) => ({ ...b, o: 400 - b.o, h: 400 - b.l, l: 400 - b.h, c: 400 - b.c }));
    const d = new RsiDivergence(14, 5, 5, 120);
    const hits = bars.map((b, i) => [i, d.next(b)] as const).filter(([, v]) => v.signal !== 0);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.[1].signal).toBe(-1);
  });

  it("does not compare pivots further apart than maxBars", () => {
    const bars = divergenceScenario();
    const d = new RsiDivergence(14, 5, 5, 20);
    expect(bars.map((b) => d.next(b)).every((v) => v.signal === 0)).toBe(true);
  });

  it("matches a batch pivot scan on a long random series, and peek never signals", () => {
    const left = 4;
    const right = 4;
    const maxBars = 60;
    const rsi = ref.rsi(C, 14);
    const exp = Array<number>(C.length).fill(0);
    let lastLow: { i: number; p: number; r: number } | null = null;
    let lastHigh: { i: number; p: number; r: number } | null = null;
    for (let i = left + right; i < C.length; i++) {
      const p = i - right;
      if (Number.isNaN(rsi[p] as number)) continue;
      const lowOk =
        L.slice(p - left, p).every((x) => x > (L[p] as number)) && L.slice(p + 1, i + 1).every((x) => x >= (L[p] as number));
      const highOk =
        H.slice(p - left, p).every((x) => x < (H[p] as number)) && H.slice(p + 1, i + 1).every((x) => x <= (H[p] as number));
      if (lowOk) {
        if (lastLow && p - lastLow.i <= maxBars && (L[p] as number) < lastLow.p && (rsi[p] as number) > lastLow.r) exp[i] = 1;
        lastLow = { i: p, p: L[p] as number, r: rsi[p] as number };
      }
      if (highOk) {
        if (lastHigh && p - lastHigh.i <= maxBars && (H[p] as number) > lastHigh.p && (rsi[p] as number) < lastHigh.r && exp[i] === 0) exp[i] = -1;
        lastHigh = { i: p, p: H[p] as number, r: rsi[p] as number };
      }
    }
    const d = new RsiDivergence(14, left, right, maxBars);
    const got = BARS.map((b) => {
      expect(d.peek().signal).toBe(0);
      return d.next(b).signal;
    });
    expect(got).toEqual(exp);
    expect(got.filter((x) => x === 1).length).toBeGreaterThan(5);
    expect(got.filter((x) => x === -1).length).toBeGreaterThan(5);
  });
});

// ---- generic invariants for every indicator in the catalog --------------------------------------------------------

const SPECS: IndicatorSpec[] = [...CATALOG.map((c) => c.spec), { kind: "avwap", anchor: T[300] as number }, { kind: "ha" }];

describe("every indicator: streaming invariants", () => {
  const bars = BARS.slice(0, 1500);

  it("catalog keys are unique and stable", () => {
    expect(new Set(CATALOG.map((c) => c.key)).size).toBe(CATALOG.length);
    expect(CATALOG.map((c) => c.key)).toEqual(CATALOG.map((c) => specId(c.spec)));
    expect(specsFor(["hma:21", "nope"]).map(specId)).toEqual(["hma:21", "ha"]);
  });

  it("declares its repaint behaviour and lag", () => {
    const meta = new IndicatorBank(SPECS).meta;
    expect(meta.every((m) => m.repaints === false)).toBe(true);
    for (const m of meta) if (m.pane !== "none") expect(m.lag, m.id).not.toBeNull();
  });

  it("forming-bar peeks leave no trace and equal the committed value", () => {
    const a = new IndicatorBank(SPECS);
    const b = new IndicatorBank(SPECS);
    bars.forEach((x) => {
      for (const jitter of [0.99, 1.003, 1.0007]) {
        const f = { ...x, c: x.c * jitter, h: Math.max(x.h, x.c * jitter), l: Math.min(x.l, x.c * jitter), closed: false };
        a.peek(f);
      }
      const peeked = a.peek({ ...x, closed: false });
      const committed = a.commit(x);
      expect(committed).toEqual(b.commit(x));
      // Divergence signals appear only when the confirming bar closes, never on the forming bar.
      const keep = a.columns.map((col) => !col.indicator.startsWith("rsidiv"));
      // Same arithmetic up to the order of float operations: equal within 1e-12 relative.
      peeked.forEach((pv, k) => {
        if (keep[k]) ref.expectClose(pv, committed[k] as number, 1e-12, `${a.columns[k]?.indicator}.${a.columns[k]?.output}`);
      });
      expect(peeked.filter((_, k) => !keep[k]).every((v) => v === 0)).toBe(true);
    });
  });

  it("closed values never change when later bars arrive (no repaint)", () => {
    const short = new IndicatorBank(SPECS).load(bars.slice(0, 900));
    const long = new IndicatorBank(SPECS).load(bars);
    short.forEach((col, c) => expect(Array.from(col), `column ${c}`).toEqual(Array.from(long[c] as Float64Array).slice(0, 900)));
  });

  it("amending the last bar equals computing it that way from scratch", () => {
    const provisional = bars[1000] as Bar;
    const final: Bar = { ...provisional, c: provisional.c * 1.004, h: provisional.h * 1.005, v: provisional.v + 9 };
    const a = new IndicatorBank(SPECS);
    a.load(bars.slice(0, 1000));
    a.commit(provisional);
    const amended = a.amend(final);
    const cols = new IndicatorBank(SPECS).load([...bars.slice(0, 1000), final]);
    expect(amended).toEqual(cols.map((c) => c[1000]));
    // And the stream continues correctly after the amendment.
    const next = bars[1001] as Bar;
    const clean = new IndicatorBank(SPECS);
    clean.load([...bars.slice(0, 1000), final]);
    expect(a.commit(next)).toEqual(clean.commit(next));
  });
});

// ---- effective lag (impulse-response centroid) -----------------------------------------------------------------------

function centroid(make: () => { next(x: number): number | null }, warm: number, horizon: number): number {
  const f = make();
  for (let i = 0; i < warm; i++) f.next(0);
  let num = 0;
  let den = 0;
  for (let k = 0; k < horizon; k++) {
    const y = f.next(k === 0 ? 1 : 0) ?? 0;
    num += k * y;
    den += y;
  }
  expect(den).toBeCloseTo(1, 6); // unit DC gain: the centroid is a delay
  return num / den;
}

describe("effective lag of the new smoothers", () => {
  it("SMA", () => expect(centroid(() => new Sma(20), 20, 100)).toBeCloseTo(smaLag(20), 9));
  it("ALMA", () => expect(centroid(() => new Alma(9, 0.85, 6), 9, 60)).toBeCloseTo(almaLag(9, 0.85, 6), 9));
  it("ZLEMA", () => expect(centroid(() => new Zlema(21), 60, 4000)).toBeCloseTo(zlemaLag(21), 6));
  it("T3", () => expect(centroid(() => new T3(5, 0.7), 60, 3000)).toBeCloseTo(t3Lag(5, 0.7), 6));
  it("ATR true range warm-up matches the TA-Lib convention (first ATR at index `period`)", () => {
    const a = new Atr(14);
    const firstIdx = BARS.findIndex((b) => a.next(b) !== null);
    expect(firstIdx).toBe(14);
  });
});
