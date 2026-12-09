import { LOW_SCORE, unmodelledStructure, type Candidate, type DegreeId } from "@insightaxis/ew-engine";
import type { CandleEvent, ChartPatternEvent, StructureEvent, SweepEvent, SwingEvent, ZoneState } from "@insightaxis/patterns";
import { type Computed, ID } from "./engines";
import { AGENT_VERSION, FactSink } from "./facts";
import type { Signal, ToolContext, ToolResult, Unavailable } from "./types";

const UTC_DAY_MS = 86_400_000;
const finite = (x: number): boolean => Number.isFinite(x);
const sig = (id: string, dir: "bull" | "bear", weight: number, text: string, facts: string[]): Signal => ({ id, dir, weight, text, facts });
const sgn = (x: number): "bull" | "bear" => (x >= 0 ? "bull" : "bear");

export interface Level {
  price: number;
  kind: string;
}

export interface LevelsData {
  res: Level[];
  sup: Level[];
  inZone: { side: "demand" | "supply"; bottom: number; top: number } | null;
}

export interface EwData {
  top: Partial<Record<DegreeId, Candidate>>;
  /** The second-best live count per degree. */
  alt: Partial<Record<DegreeId, Candidate>>;
}

// ---- snapshot --------------------------------------------------------------------------------------------

export function snapshotTool(ctx: ToolContext, c: Computed): ToolResult {
  const s = new FactSink("snapshot", ctx.instrument.precision);
  s.add("price.last", "Last price", ctx.lastPrice, "price");
  const a = c.atr[c.n - 1] as number;
  s.add("atr.14", "ATR 14", a, "price");
  s.add("atr.pct", "ATR 14 as a share of price", (a / ctx.lastPrice) * 100, "pct");
  s.add("bars.count", "Closed bars analysed", c.n, "int");
  const back = ctx.bars[c.n - 21];
  if (back) s.add("price.change20", "Change over 20 bars", (ctx.lastPrice / back.c - 1) * 100, "pct");
  return { tool: "snapshot", version: AGENT_VERSION, facts: s.facts, signals: [], unavailable: [] };
}

// ---- trend and momentum ------------------------------------------------------------------------------

export function trendMomentumTool(ctx: ToolContext, c: Computed): ToolResult {
  const s = new FactSink("trend_momentum", ctx.instrument.precision);
  const signals: Signal[] = [];
  const price = ctx.lastPrice;
  const a = c.atr[c.n - 1] as number;
  const hma = c.at(ID.hma, "value");
  const hmaBack = c.at(ID.hma, "value", 3);
  if (finite(hma)) {
    s.add("hma21.value", "HMA 21", hma, "price");
    s.add("price.vs_hma21", "Price versus HMA 21", (price / hma - 1) * 100, "pct");
    if (finite(hmaBack) && finite(a) && a > 0) {
      const slope = (hma - hmaBack) / a;
      const f = s.add("hma21.slope_atr", "HMA 21 change over 3 bars, in ATR", slope, "ratio");
      if (price > hma && slope > 0.1) signals.push(sig("hma.up", "bull", 1, "Price is above a rising HMA 21", [f, "price.vs_hma21"]));
      else if (price < hma && slope < -0.1) signals.push(sig("hma.down", "bear", 1, "Price is below a falling HMA 21", [f, "price.vs_hma21"]));
    }
  }
  const rsi = c.at(ID.rsi, "value");
  if (finite(rsi)) {
    const f = s.add("rsi14", "RSI 14", rsi, "ratio");
    if (rsi >= 55) signals.push(sig("rsi.high", "bull", 0.5, "RSI 14 shows upward momentum", [f]));
    else if (rsi <= 45) signals.push(sig("rsi.low", "bear", 0.5, "RSI 14 shows downward momentum", [f]));
  }
  const hist = c.at(ID.macd, "hist");
  const hslope = c.at(ID.macd, "slope");
  if (finite(hist)) {
    const f = s.add("macd.hist", "MACD 12 26 9 histogram", hist, "price");
    if (finite(hslope)) {
      const g = s.add("macd.hist_slope", "MACD 12 26 9 histogram change", hslope, "price");
      if (hist > 0 && hslope > 0) signals.push(sig("macd.up", "bull", 0.75, "The MACD 12 26 9 histogram is positive and rising", [f, g]));
      else if (hist < 0 && hslope < 0) signals.push(sig("macd.down", "bear", 0.75, "The MACD 12 26 9 histogram is negative and falling", [f, g]));
    }
  }
  const adx = c.at(ID.adx, "adx");
  const pdi = c.at(ID.adx, "plusDi");
  const mdi = c.at(ID.adx, "minusDi");
  if (finite(adx) && finite(pdi) && finite(mdi)) {
    const f = s.add("adx14", "ADX 14", adx, "ratio");
    s.add("adx.plus_di", "ADX 14 +DI", pdi, "ratio");
    s.add("adx.minus_di", "ADX 14 -DI", mdi, "ratio");
    if (adx >= 20 && pdi !== mdi) signals.push(sig(pdi > mdi ? "adx.up" : "adx.down", sgn(pdi - mdi), 0.75, `ADX 14 shows a trend and ${pdi > mdi ? "+DI is above -DI" : "-DI is above +DI"}`, [f, "adx.plus_di", "adx.minus_di"]));
  }
  const dir = c.at(ID.st, "dir");
  const up = c.at(ID.st, "up");
  const down = c.at(ID.st, "down");
  if (finite(dir)) {
    const f = s.add("supertrend.dir", "Supertrend 10 3 direction (1 up, -1 down)", dir, "int");
    const line = dir === 1 ? up : down;
    if (finite(line)) s.add("supertrend.line", "Supertrend 10 3 line", line, "price");
    signals.push(sig(dir === 1 ? "st.up" : "st.down", dir === 1 ? "bull" : "bear", 1, `Supertrend 10 3 is ${dir === 1 ? "up" : "down"}`, [f]));
  }
  const pctb = c.at(ID.bb, "pctB");
  if (finite(pctb)) {
    s.add("boll.pctb", "Bollinger 20 2 %B", pctb, "ratio");
    s.add("boll.bandwidth", "Bollinger 20 2 bandwidth", c.at(ID.bb, "bandwidth") * 100, "pct");
    s.add("boll.squeeze", "Bollinger 20 2 squeeze (narrowest in 120 bars)", c.at(ID.bb, "squeeze") === 1, "bool");
  }
  return { tool: "trend_momentum", version: AGENT_VERSION, facts: s.facts, signals, unavailable: [] };
}

// ---- market structure -------------------------------------------------------------------------------------

export function marketStructureTool(ctx: ToolContext, c: Computed): ToolResult {
  const s = new FactSink("market_structure", ctx.instrument.precision);
  const signals: Signal[] = [];
  const last = c.n - 1;
  const trend = c.patterns.trend;
  const tf = s.add("structure.trend", "Market structure trend", trend ?? "none", "text");
  if (trend) signals.push(sig(`structure.${trend}`, trend === "up" ? "bull" : "bear", 1.5, `Market structure trend is ${trend}`, [tf]));
  const ev = c.book.layer<StructureEvent>("structure").at(-1);
  if (ev) {
    const ago = last - ev.index;
    s.add("structure.last.kind", "Latest structure break", `${ev.kind} ${ev.dir}`, "text");
    const lv = s.add("structure.last.level", "Level that was broken", ev.level, "price");
    const ag = s.add("structure.last.bars_ago", "Bars since the break", ago, "int");
    if (ago <= 30) signals.push(sig(`structure.break.${ev.dir}`, ev.dir === "up" ? "bull" : "bear", ev.kind === "CHoCH" ? 1.25 : 1, `A recent ${ev.kind} ${ev.dir} closed beyond the swing`, [lv, ag]));
  }
  const swings = c.book.layer<SwingEvent>("swing");
  const lastHigh = [...swings].reverse().find((e) => e.swing.kind === "high");
  const lastLow = [...swings].reverse().find((e) => e.swing.kind === "low");
  if (lastHigh) {
    s.add("swing.high.last", "Latest swing high", lastHigh.swing.price, "price");
    if (lastHigh.swing.label) s.add("swing.high.label", "Latest swing high versus the one before", lastHigh.swing.label, "text");
  }
  if (lastLow) {
    s.add("swing.low.last", "Latest swing low", lastLow.swing.price, "price");
    if (lastLow.swing.label) s.add("swing.low.label", "Latest swing low versus the one before", lastLow.swing.label, "text");
  }
  const hl = lastHigh?.swing.label;
  const ll = lastLow?.swing.label;
  if (hl === "HH" && ll === "HL") signals.push(sig("swings.up", "bull", 0.5, "The latest swings are a higher high and a higher low", ["swing.high.label", "swing.low.label"]));
  if (hl === "LH" && ll === "LL") signals.push(sig("swings.down", "bear", 0.5, "The latest swings are a lower high and a lower low", ["swing.high.label", "swing.low.label"]));
  const sw = c.book.layer<SweepEvent>("sweep").at(-1);
  if (sw && last - sw.index <= 50) {
    s.add("sweep.last", "Latest liquidity sweep", `${sw.touches >= 2 ? "equal " : ""}${sw.side === "high" ? "highs" : "lows"} swept`, "text");
    s.add("sweep.last.level", "Level that was swept", sw.level, "price");
    const ag = s.add("sweep.last.bars_ago", "Bars since the sweep", last - sw.index, "int");
    if (last - sw.index <= 15) signals.push(sig(`sweep.${sw.side}`, sw.side === "low" ? "bull" : "bear", 0.75, `Price swept ${sw.side === "low" ? "lows" : "highs"} and closed back inside`, ["sweep.last", ag]));
  }
  return { tool: "market_structure", version: AGENT_VERSION, facts: s.facts, signals, unavailable: [] };
}

// ---- key levels -------------------------------------------------------------------------------------------

function unsweptSwings(c: Computed, bars: ToolContext["bars"], kind: "high" | "low", limit = 8): number[] {
  const out: number[] = [];
  const swings = c.book.layer<SwingEvent>("swing");
  for (let k = swings.length - 1; k >= 0 && out.length < limit; k--) {
    const sw = (swings[k] as SwingEvent).swing;
    if (sw.kind !== kind) continue;
    let broken = false;
    for (let i = sw.index + 1; i < bars.length && !broken; i++) broken = kind === "high" ? (bars[i]?.h as number) >= sw.price : (bars[i]?.l as number) <= sw.price;
    if (!broken) out.push(sw.price);
  }
  return out;
}

export function keyLevelsTool(ctx: ToolContext, c: Computed): ToolResult {
  const s = new FactSink("key_levels", ctx.instrument.precision);
  const signals: Signal[] = [];
  const price = ctx.lastPrice;
  const a = c.atr[c.n - 1] as number;
  const res: Level[] = [];
  const sup: Level[] = [];
  let inZone: LevelsData["inZone"] = null;
  const zones: ZoneState[] = [...c.book.zoneStates()].filter((z) => z.mitigatedT === null);
  for (const z of zones) {
    if (price >= z.zone.bottom && price <= z.zone.top) inZone = { side: z.zone.side, bottom: z.zone.bottom, top: z.zone.top };
    if (z.zone.side === "supply" && z.zone.bottom > price) res.push({ price: z.zone.bottom, kind: "supply zone" });
    if (z.zone.side === "demand" && z.zone.top < price) sup.push({ price: z.zone.top, kind: "demand zone" });
  }
  for (const p of unsweptSwings(c, ctx.bars, "high")) if (p > price) res.push({ price: p, kind: "unswept swing high" });
  for (const p of unsweptSwings(c, ctx.bars, "low")) if (p < price) sup.push({ price: p, kind: "unswept swing low" });
  const vwap = c.at(ID.vwap, "value");
  if (finite(vwap)) (vwap > price ? res : sup).push({ price: vwap, kind: "VWAP" });
  const tidy = (list: Level[], dirSign: 1 | -1): Level[] => {
    const sorted = [...list].sort((x, y) => dirSign * (x.price - y.price));
    const kept: Level[] = [];
    for (const l of sorted) if (!kept.some((k) => Math.abs(k.price - l.price) < 0.25 * a)) kept.push(l);
    return kept.slice(0, 3);
  };
  const R = tidy(res, 1);
  const S = tidy(sup, -1);
  R.forEach((l, i) => {
    s.add(`lvl.res${i + 1}`, `Resistance ${i + 1} (${l.kind})`, l.price, "price");
    s.add(`lvl.res${i + 1}.dist_atr`, `Resistance ${i + 1} distance in ATR`, (l.price - price) / a, "ratio");
  });
  S.forEach((l, i) => {
    s.add(`lvl.sup${i + 1}`, `Support ${i + 1} (${l.kind})`, l.price, "price");
    s.add(`lvl.sup${i + 1}.dist_atr`, `Support ${i + 1} distance in ATR`, (price - l.price) / a, "ratio");
  });
  if (inZone) {
    const f = s.add("zone.in", "Price is inside an open zone", `${inZone.side} zone`, "text");
    s.add("zone.in.bottom", "Zone bottom", inZone.bottom, "price");
    s.add("zone.in.top", "Zone top", inZone.top, "price");
    signals.push(sig(`zone.in.${inZone.side}`, inZone.side === "demand" ? "bull" : "bear", 0.75, `Price is inside a ${inZone.side} zone`, [f]));
  }
  const data: LevelsData = { res: R, sup: S, inZone };
  return { tool: "key_levels", version: AGENT_VERSION, facts: s.facts, signals, unavailable: [], data: data as unknown as Record<string, unknown> };
}

// ---- candlestick and chart patterns ----------------------------------------------------------------------

export function patternsTool(ctx: ToolContext, c: Computed): ToolResult {
  const s = new FactSink("patterns", ctx.instrument.precision);
  const signals: Signal[] = [];
  const last = c.n - 1;
  const candles = c.book.layer<CandleEvent>("candle").filter((e) => e.index >= last - 2 && e.kind !== "inside-bar");
  if (candles.length > 0) {
    s.add("candle.recent", "Candlestick patterns on the last 3 bars", candles.map((e) => `${e.kind.replace(/-/g, " ")} (${last - e.index === 0 ? "newest bar" : `${last - e.index} bar${last - e.index === 1 ? "" : "s"} back`})`).join(", "), "text");
    const now = candles.filter((e) => e.index === last && e.dir !== "neutral");
    const bull = now.filter((e) => e.dir === "bull").length;
    const bear = now.filter((e) => e.dir === "bear").length;
    if (bull > bear) signals.push(sig("candle.bull", "bull", 0.5, "A bullish candlestick pattern closed on the newest bar", ["candle.recent"]));
    if (bear > bull) signals.push(sig("candle.bear", "bear", 0.5, "A bearish candlestick pattern closed on the newest bar", ["candle.recent"]));
  }
  const chart = c.book.layer<ChartPatternEvent>("chart").at(-1);
  if (chart && last - chart.index <= 120) {
    s.add("chart.kind", "Latest confirmed chart pattern", chart.kind.replace(/-/g, " "), "text");
    s.add("chart.dir", "Direction of its breakout", chart.dir === "bull" ? "up" : "down", "text");
    s.add("chart.level", "Level that was broken", chart.level, "price");
    const t = s.add("chart.target", "Measured-move target", chart.target, "price");
    const ag = s.add("chart.bars_ago", "Bars since the breakout", last - chart.index, "int");
    if (last - chart.index <= 40) signals.push(sig(`chart.${chart.dir}`, chart.dir, 1.25, `A confirmed ${chart.kind.replace(/-/g, " ")} broke ${chart.dir === "bull" ? "up" : "down"}`, ["chart.kind", t, ag]));
  }
  return { tool: "patterns", version: AGENT_VERSION, facts: s.facts, signals, unavailable: [] };
}

// ---- Elliott Wave ------------------------------------------------------------------------------------------

const DEGREES: DegreeId[] = ["major", "intermediate", "minor"];

function ewSignal(deg: DegreeId, cand: Candidate, scoreFact: string): Signal | null {
  if (cand.score < LOW_SCORE) return null;
  const up = cand.dir === "up";
  let dirBull: boolean | null = null;
  let w = 0;
  if (cand.type === "impulse") {
    if (cand.waves === "1-2-3-4") (dirBull = up), (w = 0.75);
    else if (cand.waves === "1-2-3") (dirBull = !up), (w = 0.5);
    else (dirBull = !up), (w = 0.5); // complete: a correction is expected
  } else if (cand.status === "developing") (dirBull = up), (w = 0.5); // A-B known: C continues A
  if (dirBull === null) return null;
  return sig(`ew.${deg}`, dirBull ? "bull" : "bear", w * cand.score, `The best ${deg} count (${cand.type} ${cand.dir}, waves ${cand.waves}) points ${dirBull ? "up" : "down"} next`, [scoreFact]);
}

export function elliottTool(ctx: ToolContext, c: Computed): ToolResult {
  const s = new FactSink("elliott_wave", ctx.instrument.precision);
  const signals: Signal[] = [];
  const top: EwData["top"] = {};
  const top2: EwData["top"] = {};
  for (const d of DEGREES) {
    const snap = c.ew.snapshots[d];
    const active = snap?.candidates.filter((x) => !c.ew.invalidated[x.id]) ?? [];
    const cand = active[0];
    if (!snap || !cand) continue;
    top[d] = cand;
    s.add(`ew.${d}.type`, `Elliott Wave ${d}: best count`, `${cand.type} ${cand.dir}`, "text");
    s.add(`ew.${d}.waves`, `Elliott Wave ${d}: waves known`, cand.waves, "text");
    s.add(`ew.${d}.status`, `Elliott Wave ${d}: status`, cand.status, "text");
    const sc = s.add(`ew.${d}.score`, `Elliott Wave ${d}: relative score of rule fit`, cand.score, "score");
    s.add(`ew.${d}.invalidation`, `Elliott Wave ${d}: invalidated by a close ${cand.invalidation.side}`, cand.invalidation.price, "price");
    const t1 = cand.targets[0];
    if (t1) s.add(`ew.${d}.target1`, `Elliott Wave ${d}: first target (${t1.label})`, t1.price, "price");
    s.add(`ew.${d}.alternatives`, `Elliott Wave ${d}: other candidates`, active.length - 1, "int");
    // The wave points, so the chart overlay draws prices that are facts.
    cand.points.forEach((pt, i) => s.add(`ew.${d}.pt${i}`, `Elliott Wave ${d}: point ${pt.label}`, pt.price, "price"));
    const pivot = snap.pivots.find(p => p.index === cand.points.at(-1)?.index);
    if (pivot) {
      s.add(`ew.${d}.pivot`, `Selected ${d} countâ€™s final pivot bar (UTC)`, new Date(pivot.t).toISOString(), "text");
      s.add(`ew.${d}.confirmed`, `Selected ${d} countâ€™s final pivot confirmed at close (UTC)`, new Date(pivot.confirmedT + ctx.tfMs).toISOString(), "text");
      s.add(`ew.${d}.lag`, `Bars to confirm the ${d} pivot`, pivot.confirmedIndex - pivot.index, "int");
    }
    const alt = active[1];
    if (alt) {
      top2[d] = alt;
      s.add(`ew.${d}.alt.type`, `Elliott Wave ${d}: alternate count`, `${alt.type} ${alt.dir}`, "text");
      s.add(`ew.${d}.alt.waves`, `Elliott Wave ${d}: alternate count, waves known`, alt.waves, "text");
      s.add(`ew.${d}.alt.score`, `Elliott Wave ${d}: alternate count, relative score of rule fit`, alt.score, "score");
      s.add(`ew.${d}.alt.invalidation`, `Elliott Wave ${d}: alternate count invalidated by a close ${alt.invalidation.side}`, alt.invalidation.price, "price");
    }
    if (d !== "minor") {
      const g = ewSignal(d, cand, sc);
      if (g) signals.push(g);
    }
  }
  // The flag looks at the degrees we lean on (intermediate and major). Minor is too noisy to be a reason.
  const reasons: { code: string; text: string }[] = [];
  for (const d of ["major", "intermediate"] as const) {
    const u = unmodelledStructure(c.ew.snapshots[d]);
    for (const r of u.reasons) reasons.push({ code: `${d}:${r.code}`, text: `${d}: ${r.text}` });
  }
  s.add("ew.unmodelled", "An unmodelled structure is possible (diagonal, triangle, complex correction, or a weak fit)", reasons.length > 0, "bool");
  const data = { top, alt: top2, reasons, low: reasons.some((r) => r.code.endsWith("low-score") || r.code.endsWith("no-candidate")) };
  return { tool: "elliott_wave", version: AGENT_VERSION, facts: s.facts, signals, unavailable: [], data };
}

// ---- order flow ---------------------------------------------------------------------------------------------

export async function orderFlowTool(ctx: ToolContext, c: Computed): Promise<ToolResult> {
  const s = new FactSink("order_flow", ctx.instrument.precision);
  const signals: Signal[] = [];
  const unavailable: Unavailable[] = [];
  const tail = ctx.bars.slice(-30);
  const split = tail.length > 0 && tail.every((b) => b.bv !== undefined);
  const venueNote = `${ctx.instrument.venue} ${ctx.instrument.marketType}`;
  if (!split) {
    const reason = `No buy/sell split on this feed (${venueNote}). Only Binance reports taker-buy volume.`;
    unavailable.push({ id: "volume_delta", reason }, { id: "cvd", reason });
  } else {
    const d0 = c.at(ID.vdelta, "value");
    s.add("flow.delta.last", "Volume delta of the last closed bar", d0, "volume");
    let sum = 0;
    for (let k = 0; k < 20; k++) sum += c.at(ID.vdelta, "value", k);
    if (finite(sum)) {
      const f = s.add("flow.delta.sum20", "Volume delta over the last 20 bars", sum, "volume");
      if (sum !== 0) signals.push(sig(sum > 0 ? "delta.up" : "delta.down", sgn(sum), 0.5, `Taker ${sum > 0 ? "buying" : "selling"} outweighed the other side over the recent bars`, [f]));
    }
    const cvd = c.at(ID.cvd, "value");
    if (finite(cvd)) {
      s.add("flow.cvd.session", "CVD since 00:00 UTC", cvd, "volume");
      const before = c.at(ID.cvd, "value", 20);
      const currentBar = ctx.bars.at(-1);
      const previousBar = ctx.bars.at(-21);
      // CVD resets at UTC midnight. Within a session the change repeats the volume delta vote above.
      if (finite(before) && currentBar && previousBar && Math.floor(currentBar.t / UTC_DAY_MS) === Math.floor(previousBar.t / UTC_DAY_MS)) {
        s.add("flow.cvd.change20", "CVD change over 20 bars in this UTC session", cvd - before, "volume");
      }
    } else unavailable.push({ id: "cvd", reason: "A bar in this UTC session has no buy/sell split, so the running total is unknown." });
  }
  const bookOk = ctx.instrument.venue === "binance" && ctx.instrument.marketType === "spot" && ctx.fetchers.book;
  if (!bookOk) {
    unavailable.push({ id: "order_book_imbalance", reason: `No order-book feed for ${venueNote}. Only Binance spot has one.` });
  } else {
    let sample = null;
    try {
      sample = await (ctx.fetchers.book as NonNullable<typeof ctx.fetchers.book>)();
    } catch {
      sample = null;
    }
    if (!sample) unavailable.push({ id: "order_book_imbalance", reason: "The depth feed gave no reading." });
    else {
      s.add("flow.obi", "Order-book imbalance (best 10 levels, live context)", sample.obi, "ratio");
      s.add("flow.obi.bid", "Bid size, best 10 levels", sample.bid, "volume");
      s.add("flow.obi.ask", "Ask size, best 10 levels", sample.ask, "volume");
    }
  }
  return { tool: "order_flow", version: AGENT_VERSION, facts: s.facts, signals, unavailable };
}

// ---- derivatives and macro -----------------------------------------------------------------------------------

export async function derivativesTool(ctx: ToolContext): Promise<ToolResult> {
  const s = new FactSink("derivatives_context", ctx.instrument.precision);
  const signals: Signal[] = [];
  const unavailable: Unavailable[] = [];
  let d = null;
  const canUseDerivatives = ctx.instrument.marketType === "perp" || ctx.instrument.assetClass === "crypto";
  if (canUseDerivatives && ctx.fetchers.derivatives) {
    try {
      d = await ctx.fetchers.derivatives();
    } catch {
      d = null;
    }
  }
  if (!d || (d.funding_rate === null && d.open_interest === null)) {
    unavailable.push({ id: "derivatives", reason: canUseDerivatives ? "The venue gave no funding or open interest for this symbol." : "This market does not provide perpetual funding or open interest." });
  } else {
    if (d.funding_rate !== null) {
      const pct = d.funding_rate * 100;
      s.add("deriv.funding", "Funding rate per interval (live context)", pct, "pct");
    }
    if (d.open_interest !== null) s.add("deriv.oi", "Open interest", d.open_interest, "volume");
  }
  return { tool: "derivatives_context", version: AGENT_VERSION, facts: s.facts, signals, unavailable };
}

export async function macroTool(ctx: ToolContext): Promise<ToolResult> {
  const s = new FactSink("macro_context", ctx.instrument.precision);
  const unavailable: Unavailable[] = [];
  let m = null;
  if (ctx.fetchers.macro) {
    try {
      m = await ctx.fetchers.macro();
    } catch {
      m = null;
    }
  }
  if (!m || m.quotes.length === 0) unavailable.push({ id: "macro", reason: "No macro quotes were available (Yahoo Finance is delayed and may be switched off)." });
  else
    for (const q of m.quotes) {
      s.add(`macro.${q.id}`, `${q.label} (delayed)`, q.last, "ratio");
      if (q.changePct !== null) s.add(`macro.${q.id}.chg`, `${q.label} change (delayed)`, q.changePct, "pct");
    }
  return { tool: "macro_context", version: AGENT_VERSION, facts: s.facts, signals: [], unavailable };
}

// ---- higher timeframe ----------------------------------------------------------------------------------------

export function higherTimeframeTool(ctx: ToolContext, c: Computed, h: Computed | null): ToolResult {
  const s = new FactSink("higher_timeframe", ctx.instrument.precision);
  const signals: Signal[] = [];
  const unavailable: Unavailable[] = [];
  if (!ctx.htf || !h || h.n < 60) {
    unavailable.push({ id: "higher_timeframe", reason: "No higher timeframe is loaded for this chart." });
    return { tool: "higher_timeframe", version: AGENT_VERSION, facts: [], signals, unavailable };
  }
  void c;
  const tf = ctx.htf.timeframe;
  const price = ctx.lastPrice;
  const hma = h.at(ID.hma, "value");
  const dir = h.at(ID.st, "dir");
  s.add("htf.timeframe", "Higher timeframe", tf, "text");
  if (finite(hma)) s.add("htf.vs_hma21", `Price versus HMA 21 on ${tf}`, (price / hma - 1) * 100, "pct");
  if (finite(dir)) {
    const f = s.add("htf.supertrend", `Supertrend 10 3 on ${tf} (1 up, -1 down)`, dir, "int");
    signals.push(sig(dir === 1 ? "htf.up" : "htf.down", dir === 1 ? "bull" : "bear", 1.5, `The higher timeframe (${tf}) Supertrend 10 3 is ${dir === 1 ? "up" : "down"}`, [f]));
  }
  const trend = h.patterns.trend;
  if (trend) s.add("htf.structure", `Market structure trend on ${tf}`, trend, "text");
  return { tool: "higher_timeframe", version: AGENT_VERSION, facts: s.facts, signals, unavailable };
}
