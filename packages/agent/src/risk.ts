/**
 * risk_calculator: position size from your account size and the share of it you are willing to lose if the stop is hit.
 * Runs in your browser only. Account size and risk % are never sent to the API or to a model.
 */
export interface PositionSize {
  /** Amount lost if the stop fills exactly (account x risk %). */
  riskAmount: number;
  /** Units of the instrument (coins, shares, lots in the quote's base unit). */
  units: number;
  /** units x entry. */
  notional: number;
  /** notional / account. Above 1 means the size needs leverage. */
  leverage: number;
}

export function positionSize(input: { account: number; riskPct: number; entry: number; stop: number }): PositionSize | null {
  const { account, riskPct, entry, stop } = input;
  if (![account, riskPct, entry, stop].every(Number.isFinite)) return null;
  if (account <= 0 || riskPct <= 0 || riskPct > 100 || entry <= 0 || stop <= 0) return null;
  const perUnit = Math.abs(entry - stop);
  if (perUnit <= 0) return null;
  const riskAmount = (account * riskPct) / 100;
  const units = riskAmount / perUnit;
  const notional = units * entry;
  return { riskAmount, units, notional, leverage: notional / account };
}
