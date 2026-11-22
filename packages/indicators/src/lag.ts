import { almaPeak } from "./lowlag";
/**
 * Effective lag, defined as the centroid of the filter's impulse response
 * (its group delay at zero frequency), in bars:  lag = Σ k·h[k] / Σ h[k].
 * For linear smoothers this is exact; tests verify it numerically by feeding
 * an impulse through the streaming implementation. Non-linear or adaptive
 * indicators get bounds or a plain-language label instead of a number.
 */
export const emaLag = (period: number): number => (period - 1) / 2;
export const smaLag = (period: number): number => (period - 1) / 2;
export const wmaLag = (period: number): number => (period - 1) / 3;
/** Wilder smoothing (alpha = 1/n) has centroid (1 - a) / a = n - 1. */
export const wilderLag = (period: number): number => period - 1;

export function hmaLag(period: number): number {
  const half = Math.floor(period / 2);
  const smooth = Math.floor(Math.sqrt(period));
  // Linear combination of filters: centroids combine with the same weights.
  return 2 * wmaLag(half) - wmaLag(period) + wmaLag(smooth);
}

/** ALMA weights are Gaussian around `floor(offset * (period - 1))`; the centroid is exact for the truncated window. */
export function almaLag(period: number, offset: number, sigma: number): number {
  const m = almaPeak(period, offset);
  const s = period / sigma;
  let sw = 0;
  let sk = 0;
  for (let i = 0; i < period; i++) {
    const w = Math.exp(-((i - m) * (i - m)) / (2 * s * s));
    sw += w;
    sk += w * (period - 1 - i);
  }
  return sk / sw;
}

/** ZLEMA = EMA(2x - x[lag]): the EMA's delay minus the compensation. */
export const zlemaLag = (period: number): number => emaLag(period) - Math.floor((period - 1) / 2);

/** T3 is a linear mix of 3rd..6th order cascaded EMAs, whose delays are n times one EMA's. */
export function t3Lag(period: number, v: number): number {
  const c1 = -(v ** 3);
  const c2 = 3 * v * v + 3 * v ** 3;
  const c3 = -6 * v * v - 3 * v - 3 * v ** 3;
  const c4 = 1 + 3 * v + v ** 3 + 3 * v * v;
  return emaLag(period) * (3 * c4 + 4 * c3 + 5 * c2 + 6 * c1);
}

export interface LagInfo {
  /** Headline lag in bars, or null when the output has no DC response (e.g. MACD line) or is not linear. */
  bars: number | null;
  /** Short UI label, e.g. "lag 0.3 bars". */
  label: string;
  /** One-sentence explanation for the tooltip. */
  detail: string;
}

const fmt = (x: number): string => (Number.isInteger(x) ? String(x) : x.toFixed(1));
const bars = (b: number): string => `lag ${fmt(b)} bars`;

export function lagInfoHma(period: number): LagInfo {
  const b = hmaLag(period);
  return {
    bars: b,
    label: bars(b),
    detail: `Impulse-response centroid of HMA(${period}). Near-zero by construction on linear trends; it overshoots after sharp reversals.`,
  };
}

export function lagInfoAlma(period: number, offset: number, sigma: number): LagInfo {
  const b = almaLag(period, offset, sigma);
  return {
    bars: b,
    label: bars(b),
    detail: `Centroid of ALMA(${period}, offset ${offset}, sigma ${sigma}): a Gaussian window peaking ${fmt(period - 1 - almaPeak(period, offset))} bars before the newest bar.`,
  };
}

export function lagInfoKama(period: number, fast: number, slow: number): LagInfo {
  const lo = emaLag(fast);
  const hi = emaLag(slow);
  return {
    bars: null,
    label: `lag ${fmt(lo)}–${fmt(hi)} bars`,
    detail: `KAMA(${period}) adapts: it behaves like an EMA(${fast}) in clean trends (${fmt(lo)} bars) and like an EMA(${slow}) in chop (${fmt(hi)} bars).`,
  };
}

export function lagInfoZlema(period: number): LagInfo {
  const b = zlemaLag(period);
  return {
    bars: b,
    label: bars(b),
    detail: `ZLEMA(${period}) cancels an EMA's delay on linear trends (${fmt(b)} bars). It overshoots at reversals.`,
  };
}

export function lagInfoT3(period: number, v: number): LagInfo {
  const b = t3Lag(period, v);
  return {
    bars: b,
    label: bars(b),
    detail: `Centroid of T3(${period}, v=${v}), a mix of six chained EMAs that is smoother than an EMA with less delay.`,
  };
}

export function lagInfoSma(period: number, what = "Moving average"): LagInfo {
  const b = smaLag(period);
  return { bars: b, label: bars(b), detail: `${what} over ${period} bars: centroid at (n - 1) / 2.` };
}

export function lagInfoEma(period: number, what = "EMA"): LagInfo {
  const b = emaLag(period);
  return { bars: b, label: bars(b), detail: `${what}(${period}): centroid at (n - 1) / 2.` };
}

export function lagInfoRsi(period: number): LagInfo {
  const b = wilderLag(period);
  return {
    bars: b,
    label: bars(b),
    detail: `Centroid of the Wilder smoothing (alpha = 1/${period}) applied to gains and losses.`,
  };
}

export function lagInfoAdx(period: number): LagInfo {
  return {
    bars: null,
    label: `lag ≈ ${fmt(wilderLag(period))}–${fmt(2 * wilderLag(period))} bars`,
    detail: `+DI/-DI use Wilder smoothing (${fmt(wilderLag(period))} bars); ADX smooths DX again, roughly doubling it.`,
  };
}

export function lagInfoMacd(fast: number, slow: number, signal: number): LagInfo {
  return {
    bars: null,
    label: `lag ${fmt(emaLag(fast))}–${fmt(emaLag(slow))} + ${fmt(emaLag(signal))} bars`,
    detail: `MACD line = EMA(${fast}) − EMA(${slow}) (centroids ${fmt(emaLag(fast))} and ${fmt(emaLag(slow))} bars); the signal EMA(${signal}) adds ${fmt(emaLag(signal))} bars.`,
  };
}

export const lagInfoSupertrend = (period: number, mult: number): LagInfo => ({
  bars: null,
  label: "flips after a close",
  detail: `Supertrend(${period}, ${mult}) is a stop-and-reverse line: it only flips once a bar closes beyond the opposite ATR band, so a flip is confirmed but late.`,
});

export const lagInfoVwap = (what: string): LagInfo => ({
  bars: null,
  label: "cumulative",
  detail: `${what} VWAP is a running average since its start, so it reacts less as the session ages.`,
});

export const lagInfoObv: LagInfo = {
  bars: 0,
  label: "no lag",
  detail: "On-balance volume is a running total of signed volume; it has no smoothing.",
};

export const lagInfoDivergence = (right: number): LagInfo => ({
  bars: right,
  label: `confirms +${right} bars`,
  detail: `A pivot needs ${right} bars on its right side before it exists, so a divergence is reported ${right} bars after the pivot. It does not repaint once shown.`,
});

export const lagInfoVolumeDelta: LagInfo = {
  bars: 0,
  label: "no lag",
  detail: "Volume delta is bought minus sold volume of each bar. It needs the venue's buy/sell split and is never estimated.",
};

export const lagInfoCvd: LagInfo = {
  bars: 0,
  label: "no lag",
  detail: "Running total of volume delta, restarted at 00:00 UTC. It needs the venue's buy/sell split on every bar of the session.",
};