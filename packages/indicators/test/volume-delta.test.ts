import { describe, expect, it } from "vitest";
import { Cvd, IndicatorBank, VolumeDelta, specsFor, type Bar } from "../src";

const DAY = 86_400_000;
const b = (t: number, v: number, bv?: number): Bar => ({ t, o: 1, h: 2, l: 0.5, c: 1.5, v, closed: true, ...(bv === undefined ? {} : { bv }) });

describe("volume delta (hand-computed: delta = 2 bv - v)", () => {
  it("is bought minus sold volume of the bar", () => {
    const d = new VolumeDelta();
    // v 10: bought 7, sold 3 -> +4;  bought 0 -> -10 (a real zero is a value);  bought 10 -> +10;  bought 5 -> 0.
    expect(d.next(b(0, 10, 7))).toBe(4);
    expect(d.next(b(1, 10, 0))).toBe(-10);
    expect(d.next(b(2, 10, 10))).toBe(10);
    expect(d.next(b(3, 10, 5))).toBe(0);
  });

  it("is null, never an estimate, when the venue gives no buy/sell split", () => {
    const d = new VolumeDelta();
    expect(d.next(b(0, 10))).toBeNull();
    expect(d.next({ ...b(1, 10), bv: Number.NaN })).toBeNull();
  });

  it("peek gives the same value and changes nothing", () => {
    const d = new VolumeDelta();
    expect(d.peek(b(0, 10, 7))).toBe(4);
    expect(d.next(b(0, 10, 2))).toBe(-6);
  });
});

describe("CVD (cumulative volume delta, restarted at 00:00 UTC)", () => {
  // Session 1 (day 0):  b0 v10 bv7 -> +4 -> 4;   b1 v4 bv1 -> -2 -> 2
  // Session 2 (day 1):  b2 v6 bv6 -> +6 -> 6 (restart);   b3 has no split -> unknown;   b4 v5 bv5 -> still unknown (the total is lost for the session)
  // Session 3 (day 2):  b5 v3 bv0 -> -3 -> -3 (a new session recovers)
  const bars = [b(0, 10, 7), b(1000, 4, 1), b(DAY, 6, 6), b(DAY + 1000, 2), b(DAY + 2000, 5, 5), b(2 * DAY, 3, 0)];

  it("sums the delta, restarts each session and refuses to guess after a bar without a split", () => {
    const c = new Cvd();
    expect(bars.map((x) => c.next(x))).toEqual([4, 2, 6, null, null, -3]);
  });

  it("peek on the forming bar adds its delta without committing it", () => {
    const c = new Cvd();
    c.next(b(0, 10, 7));
    expect(c.peek(b(1000, 4, 1))).toBe(2);
    expect(c.peek(b(1000, 4, 4))).toBe(8); // a different forming value: 4 + (2 x 4 - 4)
    expect(c.next(b(1000, 4, 1))).toBe(2); // peek left no trace
    expect(c.peek(b(2000, 1))).toBeNull(); // a forming bar without the split
  });

  it("clone is independent", () => {
    const c = new Cvd();
    c.next(b(0, 10, 7));
    const d = c.clone();
    d.next(b(1000, 10, 10));
    expect(c.next(b(1000, 4, 1))).toBe(2);
    expect(d.next(b(2000, 2, 2))).toBe(4 + 10 + 2);
  });

  it("a custom session length restarts at that boundary", () => {
    const c = new Cvd(1000);
    expect([b(0, 2, 2), b(500, 2, 2), b(1000, 2, 0)].map((x) => c.next(x))).toEqual([2, 4, -2]);
  });
});

describe("in the indicator bank", () => {
  it("loads both columns, NaN where the split is unknown", () => {
    const bank = new IndicatorBank([{ kind: "vdelta" }, { kind: "cvd" }]);
    const cols = bank.load([b(0, 10, 7), b(1000, 4, 1), b(DAY, 6), b(DAY + 1000, 2, 2)]);
    expect(bank.columns.map((c) => `${c.indicator}.${c.output}`)).toEqual(["vdelta.value", "cvd.value"]);
    expect(Array.from(cols[0] as Float64Array)).toEqual([4, -2, Number.NaN, 2]);
    expect(Array.from(cols[1] as Float64Array)).toEqual([4, 2, Number.NaN, Number.NaN]); // session 2 lost its total at b2
    expect(bank.meta.every((m) => m.pane === "own" && !m.repaints)).toBe(true);
  });

  it("is selectable from the catalog", () => {
    const ids = specsFor(["vdelta", "cvd"]).map((s) => s.kind);
    expect(ids).toEqual(["vdelta", "cvd", "ha"]);
  });
});
