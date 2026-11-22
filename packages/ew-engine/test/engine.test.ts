import { Atr } from "@insightaxis/indicators";
import { describe, expect, it } from "vitest";
import { AtrZigzag, EwEngine, applyEwEvents, type EwEvent, type Snapshot } from "../src";
import { MIN, mirror, walk, zig } from "./helpers";

function pivotsOf(bars: ReturnType<typeof zig>, k: number) {
  const atr = new Atr(14);
  const zz = new AtrZigzag(k);
  bars.forEach((b, i) => zz.next({ index: i, t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }, atr.next(b) ?? Number.NaN));
  return zz.pivots;
}

// Legs of the zig() fixtures below (wick 0.25): a pivot at a high sits 0.25 above its close, at a low 0.25 below.
const WAVE5 = zig([
  [0, 100],
  [16, 100],
  [26, 130], // top of wave 1
  [36, 115], // end of wave 2
  [46, 175], // end of wave 3
  [56, 150], // end of wave 4
  [66, 190], // end of wave 5
  [80, 150], // the correction that confirms it
]);

describe("ATR-adaptive zigzag", () => {
  it("confirms the extremes of each leg, late, in alternating order", () => {
    const p = pivotsOf(WAVE5, 2.5);
    expect(p.map((x) => [x.kind, x.index, x.price])).toEqual([
      ["low", 0, 99.75],
      ["high", 26, 130.25],
      ["low", 36, 114.75],
      ["high", 46, 175.25],
      ["low", 56, 149.75],
      ["high", 66, 190.25],
    ]);
    for (const x of p) expect(x.confirmedIndex).toBeGreaterThan(x.index);
    expect(p.map((x) => x.kind)).toEqual(["low", "high", "low", "high", "low", "high"]);
  });

  it("a pullback smaller than k ATR is not a pivot, and a bigger k finds fewer pivots", () => {
    const small = zig([[0, 100], [16, 100], [26, 130], [30, 126], [40, 150], [50, 120]]);
    const p = pivotsOf(small, 2.5);
    expect(p.some((x) => x.index === 26)).toBe(false); // a 4-point dip is under 2.5 ATR here
    const bars = walk(3000, 5);
    const counts = [1.5, 3, 6, 12].map((k) => pivotsOf(bars, k).length);
    expect(counts[0]).toBeGreaterThan(counts[1] as number);
    expect(counts[1]).toBeGreaterThan(counts[2] as number);
    expect(counts[2]).toBeGreaterThan(counts[3] as number);
    expect(counts[3]).toBeGreaterThan(0);
  });

  it("never revises a pivot: pivots of a prefix equal the first pivots of the full run", () => {
    const bars = walk(4000, 9);
    const all = pivotsOf(bars, 3);
    for (const n of [500, 1777, 3500]) {
      const prefix = pivotsOf(bars.slice(0, n), 3);
      expect(prefix.length).toBeGreaterThan(0);
      expect(JSON.stringify(prefix)).toBe(JSON.stringify(all.slice(0, prefix.length)));
      expect(all.slice(0, prefix.length).every((x) => x.confirmedIndex < n)).toBe(true);
    }
  });

  it("an upside-down market gives mirrored pivots", () => {
    const bars = walk(4000, 9);
    const a = pivotsOf(bars, 3);
    const b = pivotsOf(mirror(bars, 400), 3);
    expect(b.map((x) => [x.kind === "high" ? "low" : "high", x.index, x.confirmedIndex, 400 - x.price])).toEqual(
      a.map((x) => [x.kind, x.index, x.confirmedIndex, x.price]),
    );
  });
});

function runEngine(bars: ReturnType<typeof zig>) {
  const e = new EwEngine();
  const events = e.load(bars);
  return { e, events };
}
const snaps = (events: EwEvent[], degree: string): Snapshot[] => events.flatMap((x) => (x.type === "snapshot" && x.snapshot.degree === degree ? [x.snapshot] : []));

describe("engine on a clean five-wave advance", () => {
  const { e, events } = runEngine(WAVE5);

  it("the intermediate degree labels it as a complete impulse once wave 5 is confirmed", () => {
    const last = snaps(events, "intermediate").at(-1) as Snapshot;
    const top = last.candidates[0];
    expect(top?.type).toBe("impulse");
    expect(top?.status).toBe("complete");
    expect(top?.dir).toBe("up");
    expect(top?.points.map((p) => [p.label, p.price])).toEqual([
      ["0", 99.75],
      ["1", 130.25],
      ["2", 114.75],
      ["3", 175.25],
      ["4", 149.75],
      ["5", 190.25],
    ]);
    expect(top?.rules.filter((r) => r.kind === "hard").every((r) => r.pass)).toBe(true);
    // Wave 3 is 60.5 against waves 1 (30.5) and 5 (40.5), wave 2 retraces 15.5 / 30.5.
    expect(top?.rules.find((r) => r.id === "G2")?.value).toBeCloseTo(15.5 / 30.5, 12);
    expect(top?.invalidation).toMatchObject({ price: 190.25, side: "above" });
    expect(top?.knownAt).toBe(last.index);
  });

  it("a count that stops before the newest pivot is only listed when it is finished", () => {
    for (const s of snaps(events, "intermediate")) {
      const newest = s.pivots.at(-1)!;
      for (const c of s.candidates) if (c.points.at(-1)!.t !== newest.t) expect(c.status).toBe("complete");
    }
  });

  it("every candidate in a snapshot passes every hard rule, and the list is ranked by score", () => {
    for (const s of snaps(events, "minor").concat(snaps(events, "intermediate"))) {
      for (const c of s.candidates) expect(c.rules.filter((r) => r.kind === "hard").every((r) => r.pass)).toBe(true);
      const scores = s.candidates.map((c) => c.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
  });

  it("a larger degree sees fewer, larger swings", () => {
    const n = (d: "minor" | "intermediate" | "major") => e.pivots(d).length;
    expect(n("minor")).toBeGreaterThanOrEqual(n("intermediate"));
    expect(n("intermediate")).toBeGreaterThanOrEqual(n("major"));
  });

  it("state() holds the newest snapshot per degree", () => {
    const st = e.state();
    expect(st.snapshots.intermediate?.index).toBe((snaps(events, "intermediate").at(-1) as Snapshot).index);
    expect(Object.keys(st.snapshots).length).toBeGreaterThanOrEqual(2);
  });
});

describe("invalidation", () => {
  // Same advance, but after wave 4 price falls back through the top of wave 1 (130.25) instead of rising.
  const broken = zig([
    [0, 100],
    [16, 100],
    [26, 130],
    [36, 115],
    [46, 175],
    [56, 150],
    [62, 150.5],
    [75, 118],
  ]);

  it("reports the first close beyond the level as an event, once, and the candidate stays in its snapshot", () => {
    const { e, events } = runEngine(broken);
    const dead = events.filter((x): x is Extract<EwEvent, { type: "invalidated" }> => x.type === "invalidated");
    expect(dead.length).toBeGreaterThan(0);
    for (const d of dead) {
      const snap = [...snaps(events, d.degree)].reverse().find((s) => s.candidates.some((c) => c.id === d.candidateId)) as Snapshot;
      const c = snap.candidates.find((x) => x.id === d.candidateId)!;
      const bar = broken[d.index]!;
      expect(c.invalidation.side === "below" ? bar.c < c.invalidation.price : bar.c > c.invalidation.price).toBe(true);
      // It is the first such close after the candidate was known.
      for (let i = c.knownAt + 1; i < d.index; i++) {
        const b = broken[i]!;
        expect(c.invalidation.side === "below" ? b.c < c.invalidation.price : b.c > c.invalidation.price).toBe(false);
      }
    }
    expect(new Set(dead.map((d) => d.candidateId)).size).toBe(dead.length); // once each
    expect(Object.keys(e.state().invalidated).length).toBeGreaterThan(0);
  });

  it("applyEwEvents rebuilds the same state a page would hold", () => {
    const { e, events } = runEngine(broken);
    const rebuilt = applyEwEvents({ snapshots: {}, invalidated: {} }, events);
    expect(rebuilt.snapshots).toEqual(e.state().snapshots);
    for (const id of Object.keys(e.state().invalidated)) expect(rebuilt.invalidated[id]).toBeDefined();
  });
});

describe("engine properties on 4000 random-walk bars", () => {
  const bars = walk(4000, 21);
  const events = new EwEngine().load(bars);

  it("produces snapshots and candidates at every degree (the checks below are not vacuous)", () => {
    for (const d of ["minor", "intermediate", "major"]) expect(snaps(events, d).length).toBeGreaterThan(3);
    expect(snaps(events, "minor").some((s) => s.candidates.length > 0)).toBe(true);
  });

  it("has no lookahead and no repaint: events of a prefix equal the first events of the full run", () => {
    for (const n of [600, 1500, 3200]) {
      const prefix = new EwEngine().load(bars.slice(0, n));
      const fromFull = events.filter((x) => (x.type === "snapshot" ? x.snapshot.index : x.index) < n);
      expect(prefix.length).toBeGreaterThan(0);
      expect(JSON.stringify(prefix)).toBe(JSON.stringify(fromFull));
    }
  });

  it("an upside-down market gives the same ranked candidates with mirrored prices", () => {
    const flipped = new EwEngine().load(mirror(bars, 400));
    const a = events.filter((x) => x.type === "snapshot");
    const b = flipped.filter((x) => x.type === "snapshot");
    expect(b.length).toBe(a.length);
    for (let i = 0; i < a.length; i++) {
      const sa = (a[i] as { snapshot: Snapshot }).snapshot;
      const sb = (b[i] as { snapshot: Snapshot }).snapshot;
      expect(sb.candidates.map((c) => [c.id, c.type, c.status, Math.round(c.score * 1e9)])).toEqual(sa.candidates.map((c) => [c.id, c.type, c.status, Math.round(c.score * 1e9)]));
    }
    expect(flipped.filter((x) => x.type === "invalidated").length).toBe(events.filter((x) => x.type === "invalidated").length);
  });

  it("refuses a forming bar and out-of-order bars", () => {
    const e = new EwEngine();
    e.next(bars[0]!);
    expect(() => e.next({ ...bars[1]!, closed: false })).toThrow();
    expect(() => e.next(bars[0]!)).toThrow();
  });

  it("a bar's time is MIN-aligned in the fixtures (sanity)", () => {
    expect(bars[1]!.t - bars[0]!.t).toBe(MIN);
  });
});
