/**
 * Effective lag, defined as the centroid of the filter's impulse response
 * (its group delay at zero frequency), in bars:  lag = Σ k·h[k] / Σ h[k].
 * For linear smoothers this is exact; tests verify it numerically by feeding
 * an impulse through the streaming implementation.
 */
export const emaLag = (period: number): number => (period - 1) / 2;
export const wmaLag = (period: number): number => (period - 1) / 3;
/** Wilder smoothing (alpha = 1/n) has centroid (1 - a) / a = n - 1. */
export const wilderLag = (period: number): number => period - 1;

export function hmaLag(period: number): number {
  const half = Math.floor(period / 2);
  const smooth = Math.floor(Math.sqrt(period));
  // Linear combination of filters: centroids combine with the same weights.
  return 2 * wmaLag(half) - wmaLag(period) + wmaLag(smooth);
}

export interface LagInfo {
  /** Headline lag in bars, or null when the output has no DC response (e.g. MACD line). */
  bars: number | null;
  /** Short UI label, e.g. "lag 0.3 bars". */
  label: string;
  /** One-sentence explanation for the tooltip. */
  detail: string;
}

const fmt = (x: number): string => (Number.isInteger(x) ? String(x) : x.toFixed(1));

export function lagInfoHma(period: number): LagInfo {
  const b = hmaLag(period);
  return {
    bars: b,
    label: `lag ${fmt(b)} bars`,
    detail: `Impulse-response centroid of HMA(${period}). Near-zero by construction on linear trends; it overshoots after sharp reversals.`,
  };
}

export function lagInfoRsi(period: number): LagInfo {
  const b = wilderLag(period);
  return {
    bars: b,
    label: `lag ${fmt(b)} bars`,
    detail: `Centroid of the Wilder smoothing (alpha = 1/${period}) applied to gains and losses.`,
  };
}

export function lagInfoMacd(fast: number, slow: number, signal: number): LagInfo {
  return {
    bars: null,
    label: `lag ${fmt(emaLag(fast))}–${fmt(emaLag(slow))} + ${fmt(emaLag(signal))} bars`,
    detail: `MACD line = EMA(${fast}) − EMA(${slow}) (centroids ${fmt(emaLag(fast))} and ${fmt(emaLag(slow))} bars); the signal EMA(${signal}) adds ${fmt(emaLag(signal))} bars.`,
  };
}
