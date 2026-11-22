import type { Series, StructureEvent, Swing } from "./types";

/**
 * Market structure from confirmed swings.
 *
 * A bar that CLOSES beyond the most recent unbroken swing high breaks it; beyond the most recent unbroken
 * swing low, the same downwards. A break in the direction of the current trend is a BOS (break of structure,
 * continuation). A break against it is a CHoCH (change of character) and flips the trend. With no trend yet,
 * the first break is a BOS and sets the trend. A broken swing is used up: it cannot fire again.
 * Wicks do not count; only closes. Events are emitted on the closing bar.
 */
export class MarketStructure {
  trend: "up" | "down" | null = null;
  private hi: Swing | null = null;
  private lo: Swing | null = null;

  private upWins(close: number): boolean {
    const hi = this.hi as Swing;
    const lo = this.lo as Swing;
    if (hi.confirmedIndex !== lo.confirmedIndex) return hi.confirmedIndex > lo.confirmedIndex;
    return close - hi.price > lo.price - close;
  }

  /** Call once per closed bar with the swings confirmed by that bar (oldest first). */
  next(s: Series, confirmed: readonly Swing[]): StructureEvent[] {
    for (const sw of confirmed) {
      if (sw.kind === "high") this.hi = sw;
      else this.lo = sw;
    }
    const i = s.length - 1;
    const close = s.c[i] as number;
    const t = s.t[i] as number;
    const out: StructureEvent[] = [];
    const upBreak = this.hi !== null && close > this.hi.price;
    const downBreak = this.lo !== null && close < this.lo.price;
    // If one close breaks both (the swings overlap), the more recently confirmed swing decides.
    const preferUp = upBreak && (!downBreak || this.upWins(close));
    if (preferUp && this.hi) {
      const kind = this.trend === "down" ? "CHoCH" : "BOS";
      out.push({ id: `structure:${kind}:up:${t}`, layer: "structure", kind, dir: "up", level: this.hi.price, from: { index: this.hi.index, t: this.hi.t }, trend: "up", index: i, t });
      this.trend = "up";
      this.hi = null;
    } else if (downBreak && this.lo) {
      const kind = this.trend === "up" ? "CHoCH" : "BOS";
      out.push({ id: `structure:${kind}:down:${t}`, layer: "structure", kind, dir: "down", level: this.lo.price, from: { index: this.lo.index, t: this.lo.t }, trend: "down", index: i, t });
      this.trend = "down";
      this.lo = null;
    }
    return out;
  }
}
