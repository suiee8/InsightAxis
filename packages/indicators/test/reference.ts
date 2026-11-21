// Naive batch reference implementations written directly from the definitions.
// They are O(N * period) on purpose: simple enough to trust by inspection.

export function randomWalk(n: number, seed = 7, start = 100): number[] {
  let s = seed >>> 0;
  const rand = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  let x = start;
  for (let i = 0; i < n; i++) {
    x = Math.max(0.01, x * (1 + (rand() - 0.5) * 0.02));
    out.push(x);
  }
  return out;
}

export function wma(xs: readonly number[], n: number): number[] {
  const d = (n * (n + 1)) / 2;
  return xs.map((_, i) => {
    if (i < n - 1) return Number.NaN;
    let s = 0;
    for (let j = 0; j < n; j++) s += (j + 1) * (xs[i - n + 1 + j] as number);
    return s / d;
  });
}

export function ema(xs: readonly number[], n: number, k = 2 / (n + 1)): number[] {
  const out: number[] = [];
  let prev = Number.NaN;
  for (let i = 0; i < xs.length; i++) {
    if (i < n - 1) out.push(Number.NaN);
    else if (i === n - 1) {
      prev = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
      out.push(prev);
    } else {
      prev = prev + k * ((xs[i] as number) - prev);
      out.push(prev);
    }
  }
  return out;
}

export function hma(xs: readonly number[], n: number): number[] {
  const half = wma(xs, Math.floor(n / 2));
  const full = wma(xs, n);
  const diff = xs.map((_, i) => 2 * (half[i] as number) - (full[i] as number));
  const firstValid = n - 1;
  const tail = wma(diff.slice(firstValid), Math.floor(Math.sqrt(n)));
  return [...Array<number>(firstValid).fill(Number.NaN), ...tail];
}

export function rsi(xs: readonly number[], n: number): number[] {
  const out: number[] = [Number.NaN];
  let ag = 0;
  let al = 0;
  for (let i = 1; i < xs.length; i++) {
    const d = (xs[i] as number) - (xs[i - 1] as number);
    const g = Math.max(d, 0);
    const l = Math.max(-d, 0);
    if (i < n) {
      ag += g;
      al += l;
      out.push(Number.NaN);
    } else if (i === n) {
      ag = (ag + g) / n;
      al = (al + l) / n;
      out.push(ag + al === 0 ? 0 : (100 * ag) / (ag + al));
    } else {
      ag = (ag * (n - 1) + g) / n;
      al = (al * (n - 1) + l) / n;
      out.push(ag + al === 0 ? 0 : (100 * ag) / (ag + al));
    }
  }
  return out;
}

export function macd(
  xs: readonly number[],
  fast: number,
  slow: number,
  signal: number,
): { macd: number[]; signal: number[]; hist: number[] } {
  const start = slow - 1;
  const kf = 2 / (fast + 1);
  const ks = 2 / (slow + 1);
  const m: number[] = xs.map(() => Number.NaN);
  let f = xs.slice(start - fast + 1, start + 1).reduce((a, b) => a + b, 0) / fast;
  let s = xs.slice(0, start + 1).reduce((a, b) => a + b, 0) / slow;
  m[start] = f - s;
  for (let i = start + 1; i < xs.length; i++) {
    f = f + kf * ((xs[i] as number) - f);
    s = s + ks * ((xs[i] as number) - s);
    m[i] = f - s;
  }
  const sigTail = ema(m.slice(start), signal);
  const sig = [...Array<number>(start).fill(Number.NaN), ...sigTail];
  return { macd: m, signal: sig, hist: m.map((v, i) => v - (sig[i] as number)) };
}

export function expectClose(actual: number, expected: number, tol: number, where: string): void {
  if (Number.isNaN(expected)) {
    if (!Number.isNaN(actual)) throw new Error(`${where}: expected NaN, got ${actual}`);
    return;
  }
  const err = Math.abs(actual - expected) / Math.max(1, Math.abs(expected));
  if (!(err <= tol)) throw new Error(`${where}: expected ${expected}, got ${actual} (rel err ${err})`);
}
