import { evaluateAlert, type AlertRule } from "@insightaxis/agent";
import { internalApi } from "./analysis";
import { internalFetch, authHeaders } from "./token";
import { timeframeMs, toBars, toInstrument, type CandlesResponse, type Timeframe } from "./analysis-input";

type Fetch = typeof fetch;

interface StoredRule extends AlertRule {
  label: string;
  repeat: "once" | "every";
}

const barsNeeded = (r: StoredRule): number => (r.kind === "wave_invalidation" || r.kind === "verdict_change" ? 1000 : r.kind === "pattern" ? 600 : 300);

export interface RunSummary {
  rules: number;
  fired: number;
  errors: number;
}

async function json<T>(f: Fetch, path: string, init?: RequestInit): Promise<T> {
  const res = await internalFetch(f, `${internalApi()}${path}`, { ...init, headers: { ...authHeaders(), ...(init?.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Evaluates every enabled rule once. Rules on the same market share one fetch of bars. A failure on one market
 * (provider down, bad data) is counted and skipped: it never stops the other rules, and it never changes a rule's
 * state, so nothing fires or is missed because of it.
 */
export async function runAlertsOnce(f: Fetch = fetch, now: number = Date.now()): Promise<RunSummary> {
  const out: RunSummary = { rules: 0, fired: 0, errors: 0 };
  const { rules } = await json<{ rules: StoredRule[] }>(f, "/api/v1/alerts/rules?enabled=true");
  out.rules = rules.length;
  const groups = new Map<string, StoredRule[]>();
  for (const r of rules) {
    const k = `${r.venue}|${r.symbol}|${r.timeframe}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [, rs] of groups) {
    const first = rs[0] as StoredRule;
    try {
      const limit = Math.max(...rs.map(barsNeeded));
      const res = await json<CandlesResponse>(f, `/api/v1/candles?venue=${encodeURIComponent(first.venue)}&symbol=${encodeURIComponent(first.symbol)}&timeframe=${first.timeframe}&limit=${limit}`);
      if (!res.columns || res.stale) throw new Error("no fresh candles");
      const { bars, forming } = toBars(res.columns);
      const last = forming ?? bars[bars.length - 1]?.c;
      if (last === undefined || bars.length < 30) throw new Error("not enough bars");
      const ctx = { instrument: toInstrument(res, last), tfMs: timeframeMs(first.timeframe as Timeframe), bars, lastPrice: last, now };
      for (const r of rs) {
        try {
          const ev = await evaluateAlert(r, ctx);
          if (ev.fired) {
            await json(f, "/api/v1/alerts/fired", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rule_id: r.id, title: ev.fired.title, body: ev.fired.body, price: ev.fired.price, state: ev.state }) });
            out.fired++;
          } else if (JSON.stringify(ev.state) !== JSON.stringify(r.state)) {
            await json(f, `/api/v1/alerts/rules/${r.id}/state`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: ev.state }) });
          }
        } catch {
          out.errors++;
        }
      }
    } catch {
      out.errors++;
    }
  }
  return out;
}

let started = false;

/** Starts the background evaluation. Safe to call twice. The first run waits one interval so the API can be up. */
export function startAlertLoop(intervalS = Number(process.env.IA_ALERT_INTERVAL_S ?? 30)): void {
  if (started) return;
  started = true;
  let busy = false;
  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await runAlertsOnce();
    } catch {
      /* the API is not up yet, or is restarting: try again next time */
    } finally {
      busy = false;
    }
  };
  const ms = Math.max(5, intervalS) * 1000;
  setInterval(() => void tick(), ms).unref?.();
}
