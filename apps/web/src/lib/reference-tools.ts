import type { RiskModel } from "./phase12";

export const SIMULATED_SIDE_COST = (10 + 2) / 10_000;

/** Price-dependent charges in units of gross stop distance. Funding is separate. */
export function barrierPayoff(entry: number, stop: number, target: number, perSide = SIMULATED_SIDE_COST) {
  if (![entry, stop, target, perSide].every(Number.isFinite) || perSide < 0 ||
    Math.min(entry, stop, target) <= 0 || (target - entry) * (entry - stop) <= 0) return null;
  const distance = Math.abs(entry - stop);
  const targetCost = perSide * (entry + target) / distance;
  const stopCost = perSide * (entry + stop) / distance;
  const win = Math.abs(target - entry) / distance - targetCost;
  const loss = 1 + stopCost;
  return { targetCost, stopCost, win, loss, breakeven: win > 0 ? loss / (win + loss) : null };
}

export function calculateRisk(input: { equity: number; percent: number; entry: number; stop: number; target: number }, model: RiskModel) {
  const { equity, percent, entry, stop, target } = input;
  if (!Object.values(input).every((value) => Number.isFinite(value) && value > 0) || percent > model.maximum_pct) return null;
  if (!((stop < entry && entry < target) || (target < entry && entry < stop))) return null;
  const distance = Math.abs(entry - stop);
  const perSide = (model.fee_bps + model.slippage_bps) / 10_000;
  if (!Number.isFinite(perSide) || perSide < 0) return null;
  const estimate = (multiple: number) => {
    return { multiple, ...barrierPayoff(entry, stop, target, multiple * perSide)! };
  };
  const cases = [estimate(1), estimate(2), estimate(3)] as const;
  const riskBudget = equity * percent / 100;
  const units = riskBudget / (distance * cases[0].loss);
  return { riskBudget, units, notional: units * entry, cases };
}
