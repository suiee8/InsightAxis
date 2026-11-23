import type { Trade } from "./live-bar";

export interface VolumeBin {
  low: number;
  high: number;
  quantity: number;
}

/** Bucket only recorded trades from the requested time period. Each quantity contributes once. */
export function volumeProfile(trades: readonly Trade[], from: number, to: number): VolumeBin[] {
  const observed = trades.filter(({ T, p, q }) =>
    T >= from && T <= to && Number.isFinite(p) && p > 0 && Number.isFinite(q) && q > 0,
  );
  if (!observed.length) return [];
  let low = Infinity;
  let high = -Infinity;
  for (const { p } of observed) {
    low = Math.min(low, p);
    high = Math.max(high, p);
  }
  const count = low === high ? 1 : 16;
  const step = (high - low) / count;
  const bins = Array.from({ length: count }, (_, i) => ({
    low: low + i * step,
    high: i === count - 1 ? high : low + (i + 1) * step,
    quantity: 0,
  }));
  for (const { p, q } of observed) {
    const index = step === 0 ? 0 : Math.min(count - 1, Math.floor((p - low) / step));
    bins[index]!.quantity += q;
  }
  return bins;
}
