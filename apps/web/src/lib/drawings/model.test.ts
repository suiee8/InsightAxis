import { describe, expect, it } from "vitest";
import {
  clipLine,
  distToSegment,
  fibExtension,
  fibRetracement,
  finalize,
  handlesOf,
  hitTest,
  logicalToTime,
  measure,
  moveHandle,
  openR,
  parseDrawings,
  positionSize,
  positionStats,
  timeToLogical,
  translate,
  type Drawing,
  type Mapper,
} from "./model";

const TF = 60_000;
const times = Array.from({ length: 10 }, (_, i) => 1_000_000 + i * TF);

/** Linear mapper: 1 bar = 10 px starting at x=0 (time = times[0]), price 100 at y=0 falling 1 per px. */
const mapper: Mapper = {
  width: 400,
  height: 300,
  tfMs: TF,
  x: (t) => ((t - times[0]!) / TF) * 10,
  y: (p) => 100 - p,
  t: (x) => times[0]! + (x / 10) * TF,
  p: (y) => 100 - y,
};

const d = (kind: Drawing["kind"], pts: [number, number][], id: string = kind): Drawing => ({
  id,
  kind,
  pts: pts.map(([bar, p]) => ({ t: times[0]! + bar * TF, p })),
});

describe("time <-> logical", () => {
  it("interpolates inside the data and extrapolates outside it", () => {
    expect(timeToLogical(times, TF, times[3]!)).toBe(3);
    expect(timeToLogical(times, TF, times[3]! + TF / 2)).toBeCloseTo(3.5, 12);
    expect(timeToLogical(times, TF, times[9]! + 5 * TF)).toBeCloseTo(14, 12);
    expect(timeToLogical(times, TF, times[0]! - 2 * TF)).toBeCloseTo(-2, 12);
  });

  it("round-trips, including with gaps in the data (weekends)", () => {
    const gappy = [0, 60_000, 120_000, 120_000 + 5 * TF, 120_000 + 6 * TF];
    for (const l of [-3.25, 0, 0.5, 2.5, 3, 3.75, 4, 7.5]) {
      expect(timeToLogical(gappy, TF, logicalToTime(gappy, TF, l))).toBeCloseTo(l, 9);
    }
  });

  it("returns 0 with no data", () => {
    expect(timeToLogical([], TF, 5)).toBe(0);
    expect(logicalToTime([], TF, 5)).toBe(0);
  });
});

describe("geometry", () => {
  it("distance to a segment clamps at the ends", () => {
    const s = { x1: 0, y1: 0, x2: 10, y2: 0 };
    expect(distToSegment(5, 3, s)).toBe(3);
    expect(distToSegment(-4, 3, s)).toBe(5);
    expect(distToSegment(5, 0, { x1: 2, y1: 2, x2: 2, y2: 2 })).toBeCloseTo(Math.hypot(3, 2), 12);
  });

  it("clips a segment, ray and full line to the plot", () => {
    const seg = { x1: 10, y1: 10, x2: 20, y2: 20 };
    expect(clipLine(seg, 100, 100, false, false)).toEqual(seg);
    const ray = clipLine(seg, 100, 100, false, true)!;
    expect(ray.x1).toBeCloseTo(10, 9);
    expect(ray.x2).toBeCloseTo(100, 9);
    expect(ray.y2).toBeCloseTo(100, 9);
    const line = clipLine(seg, 100, 100, true, true)!;
    expect(line.x1).toBeCloseTo(0, 9);
    expect(line.x2).toBeCloseTo(100, 9);
    expect(clipLine({ x1: 0, y1: 200, x2: 50, y2: 200 }, 100, 100, true, true)).toBeNull();
    expect(clipLine({ x1: 5, y1: 5, x2: 5, y2: 5 }, 100, 100, true, true)).toBeNull();
  });

  it("clips a horizontal ray that starts inside the plot", () => {
    const r = clipLine({ x1: 30, y1: 40, x2: 60, y2: 40 }, 100, 100, false, true)!;
    expect(r).toEqual({ x1: 30, y1: 40, x2: 100, y2: 40 });
  });
});

describe("fibonacci", () => {
  it("retracement: 0 at the end of the move, 1 at its start", () => {
    const up = fibRetracement({ t: 0, p: 100 }, { t: 1, p: 200 });
    expect(up.find((l) => l.level === 0)!.price).toBe(200);
    expect(up.find((l) => l.level === 1)!.price).toBe(100);
    expect(up.find((l) => l.level === 0.5)!.price).toBe(150);
    expect(up.find((l) => l.level === 0.618)!.price).toBeCloseTo(200 - 100 * 0.618, 9);
    const down = fibRetracement({ t: 0, p: 200 }, { t: 1, p: 100 });
    expect(down.find((l) => l.level === 0.382)!.price).toBeCloseTo(100 + 100 * 0.382, 9);
  });

  it("extension projects the A->B move from C", () => {
    const ext = fibExtension({ t: 0, p: 100 }, { t: 1, p: 120 }, { t: 2, p: 110 });
    expect(ext.find((l) => l.level === 1)!.price).toBe(130);
    expect(ext.find((l) => l.level === 1.618)!.price).toBeCloseTo(110 + 20 * 1.618, 9);
    expect(ext.find((l) => l.level === 0)!.price).toBe(110);
  });
});

describe("measure", () => {
  it("reports price change, percent, bars and elapsed time", () => {
    const m = measure({ t: 0, p: 100 }, { t: 5 * TF, p: 90 }, TF);
    expect(m).toEqual({ dPrice: -10, pct: -10, bars: 5, ms: 5 * TF });
  });

  it("is NaN percent from a zero price", () => {
    expect(measure({ t: 0, p: 0 }, { t: TF, p: 1 }, TF).pct).toBeNaN();
  });
});

describe("position tool", () => {
  it("derives a 1:1 stop when finished", () => {
    const pts = finalize("position", [
      { t: 0, p: 100 },
      { t: TF, p: 110 },
    ]);
    expect(pts).toHaveLength(3);
    expect(pts[2]).toEqual({ t: 0, p: 90 });
    const short = finalize("position", [
      { t: 0, p: 100 },
      { t: TF, p: 95 },
    ]);
    expect(short[2]!.p).toBe(105);
  });

  it("computes risk, reward and R:R for long and short", () => {
    const long = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 130 }, { t: 0, p: 90 }] })!;
    expect(long).toMatchObject({ side: "long", risk: 10, reward: 30, rr: 3, valid: true });
    expect(long.riskPct).toBeCloseTo(10, 12);
    expect(long.rewardPct).toBeCloseTo(30, 12);
    const short = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 80 }, { t: 0, p: 105 }] })!;
    expect(short).toMatchObject({ side: "short", risk: 5, reward: 20, rr: 4, valid: true });
  });

  it("flags a stop on the wrong side as invalid", () => {
    const bad = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 110 }, { t: 0, p: 105 }] })!;
    expect(bad.valid).toBe(false);
    const zero = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 110 }, { t: 0, p: 100 }] })!;
    expect(zero.valid).toBe(false);
    expect(zero.rr).toBeNaN();
  });

  it("open R is signed by side and scaled by the initial risk", () => {
    const long = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 130 }, { t: 0, p: 90 }] })!;
    expect(openR(long, 115)).toBe(1.5);
    expect(openR(long, 85)).toBe(-1.5);
    const short = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 80 }, { t: 0, p: 105 }] })!;
    expect(openR(short, 95)).toBe(1);
    expect(openR(short, 110)).toBe(-2);
  });

  it("sizes the position from a risk budget", () => {
    const s = positionStats({ pts: [{ t: 0, p: 100 }, { t: 1, p: 130 }, { t: 0, p: 90 }] })!;
    expect(positionSize(s, 200)).toBe(20);
  });

  it("moving the entry carries the stop's time; the stop handle only moves price", () => {
    const pos = d("position", [[0, 100], [5, 120], [0, 90]]);
    const movedEntry = moveHandle(pos, 0, { t: times[0]! + 2 * TF, p: 101 });
    expect(movedEntry.pts[0]).toEqual({ t: times[0]! + 2 * TF, p: 101 });
    expect(movedEntry.pts[2]!.t).toBe(times[0]! + 2 * TF);
    const movedStop = moveHandle(pos, 2, { t: times[0]! + 7 * TF, p: 85 });
    expect(movedStop.pts[2]).toEqual({ t: pos.pts[2]!.t, p: 85 });
  });
});

describe("hit testing and editing", () => {
  const trend = d("trend", [[0, 50], [10, 60]], "a");
  const rect = d("rect", [[20, 40], [30, 20]], "r");
  const hline = d("hline", [[0, 70]], "h");

  it("hits a line body near the line and misses far from it", () => {
    // trend runs from (0, 50) to (100, 40) in pixels
    expect(hitTest([trend], mapper, 50, 45, 6)?.id).toBe("a");
    expect(hitTest([trend], mapper, 50, 60, 6)).toBeNull();
  });

  it("prefers a handle over the body, and the selected drawing's handle first", () => {
    const hit = hitTest([trend], mapper, 1, 50, 6)!;
    expect(hit).toMatchObject({ id: "a", part: "handle", handle: 0 });
    const top = d("trend", [[0, 50], [10, 55]], "b");
    expect(hitTest([trend, top], mapper, 0, 50, 6, "a")).toMatchObject({ id: "a", part: "handle" });
  });

  it("hits the inside of a rectangle", () => {
    expect(hitTest([rect], mapper, 250, 70, 6)).toMatchObject({ id: "r", part: "body" });
    expect(hitTest([rect], mapper, 150, 70, 6)).toBeNull();
  });

  it("hits a horizontal line anywhere along the row", () => {
    expect(hitTest([hline], mapper, 300, 30, 4)).toMatchObject({ id: "h" });
    expect(hitTest([hline], mapper, 300, 40, 4)).toBeNull();
  });

  it("the topmost (last) drawing wins where two overlap", () => {
    const a = d("trend", [[0, 50], [10, 60]], "low");
    const b = d("trend", [[0, 50], [10, 60]], "high");
    expect(hitTest([a, b], mapper, 50, 45, 6)?.id).toBe("high");
  });

  it("one-point tools expose one handle", () => {
    expect(handlesOf(hline, mapper)).toHaveLength(1);
    expect(handlesOf(d("position", [[0, 100], [5, 120], [0, 90]]), mapper)).toHaveLength(3);
  });

  it("translate moves every point; moveHandle only the chosen one", () => {
    const moved = translate(trend, 2 * TF, 5);
    expect(moved.pts.map((q) => q.p)).toEqual([55, 65]);
    expect(moved.pts[0]!.t - trend.pts[0]!.t).toBe(2 * TF);
    const handle = moveHandle(trend, 1, { t: 123, p: 1 });
    expect(handle.pts[0]).toEqual(trend.pts[0]);
    expect(handle.pts[1]).toEqual({ t: 123, p: 1 });
  });

  it("a horizontal line only takes the price, a vertical line only the time", () => {
    const h = moveHandle(hline, 0, { t: 999, p: 33 });
    expect(h.pts[0]).toEqual({ t: hline.pts[0]!.t, p: 33 });
    const v = moveHandle(d("vline", [[3, 0]]), 0, { t: 999, p: 33 });
    expect(v.pts[0]).toEqual({ t: 999, p: 0 });
  });

  it("returns null when a point is off the mapper", () => {
    const off: Mapper = { ...mapper, y: () => null };
    expect(hitTest([trend], off, 50, 45, 6)).toBeNull();
  });
});

describe("persistence format", () => {
  it("keeps valid drawings and drops malformed ones", () => {
    const good = d("trend", [[0, 1], [1, 2]], "ok");
    const raw = [
      good,
      { id: "x", kind: "bogus", pts: [] },
      { id: "y", kind: "trend", pts: [{ t: 1, p: 1 }] },
      { id: "z", kind: "trend", pts: [{ t: 1, p: 1 }, { t: "2", p: 2 }] },
      { id: "n", kind: "trend", pts: [{ t: 1, p: 1 }, { t: 2, p: Number.NaN }] },
      null,
      42,
      { id: "", kind: "hline", pts: [{ t: 1, p: 1 }] },
    ];
    expect(parseDrawings(raw)).toEqual([good]);
    expect(parseDrawings("nope")).toEqual([]);
    expect(parseDrawings(undefined)).toEqual([]);
  });

  it("requires three points for a position or channel and truncates long text", () => {
    expect(parseDrawings([{ id: "p", kind: "position", pts: [{ t: 1, p: 1 }, { t: 2, p: 2 }] }])).toEqual([]);
    expect(parseDrawings([{ id: "c", kind: "channel", pts: [{ t: 1, p: 1 }, { t: 2, p: 2 }, { t: 3, p: 3 }] }])).toHaveLength(1);
    const t = parseDrawings([{ id: "t", kind: "text", pts: [{ t: 1, p: 1 }], text: "x".repeat(500) }]);
    expect(t[0]!.text).toHaveLength(200);
  });

  it("round-trips through JSON", () => {
    const list = [d("fib", [[0, 100], [8, 120]], "f"), d("position", [[1, 100], [9, 130], [1, 90]], "p")];
    expect(parseDrawings(JSON.parse(JSON.stringify(list)))).toEqual(list);
  });
});
