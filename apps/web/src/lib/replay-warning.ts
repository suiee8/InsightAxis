/** The wording the verdict card shows when a replayed out-of-sample group lost money after costs. */
export const NEGATIVE_EXPECTANCY = "negative expectancy after costs in replay";

/** Minimum trades before a replayed group's mean R is called a result (the ledger's own sample rule). */
export const REPLAY_MIN_TRADES = 30;

interface MeanR {
  n: number;
  mean_r?: number | null;
}

/** True when the group has at least 30 trades and a mean R after costs at or below zero. Fewer trades: no verdict either way. */
export function negativeExpectancy(g: MeanR | null | undefined): boolean {
  return !!g && g.n >= REPLAY_MIN_TRADES && typeof g.mean_r === "number" && g.mean_r <= 0;
}