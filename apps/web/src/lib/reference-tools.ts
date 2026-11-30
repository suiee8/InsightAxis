import type { RiskModel } from "./phase12";

export function calculateRisk(input: { equity: number; percent: number; entry: number; stop: number; target: number }, model: RiskModel) {
  const { equity, percent, entry, stop, target } = input;
  if (!Object.values(input).every((value) => Number.isFinite(value) && value > 0) || percent > model.maximum_pct) return null;
  if (!((stop < entry && entry < target) || (target < entry && entry < stop))) return null;
  const distance = Math.abs(entry - stop);
  const reward = Math.abs(target - entry) / distance;
  const perSide = (model.fee_bps + model.slippage_bps) / 10_000;
  const estimate = (multiple: number) => {
    const targetCost = multiple * perSide * (entry + target) / distance;
    const stopCost = multiple * perSide * (entry + stop) / distance;
    const win = reward - targetCost;
    const loss = 1 + stopCost;
    return { multiple, targetCost, stopCost, win, loss, breakeven: win > 0 ? loss / (win + loss) : null };
  };
  const cases = [estimate(1), estimate(2), estimate(3)] as const;
  const riskBudget = equity * percent / 100;
  const units = riskBudget / (distance * cases[0].loss);
  return { riskBudget, units, notional: units * entry, cases };
}
