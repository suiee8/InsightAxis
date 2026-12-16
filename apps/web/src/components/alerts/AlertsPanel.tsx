"use client";

import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/lib/dashboard-store";
import type { AlertEvent } from "./AlertBell";

interface Rule {
  id: string;
  label: string;
  kind: string;
  venue: string;
  symbol: string;
  timeframe: string;
  params: Record<string, unknown>;
  repeat: "once" | "every";
  enabled: boolean;
  fired_count: number;
  last_fired_at: number | null;
}

interface Status {
  telegram_configured: boolean;
  push_subscriptions: number;
  vapid_public_key: string;
}

const KINDS: Record<string, string> = {
  price: "Price level",
  indicator_cross: "Indicator cross",
  pattern: "Pattern on a closed bar",
  wave_invalidation: "Elliott Wave invalidation",
  verdict_change: "Engine verdict change",
};
const TFS = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"];
const PUSH_ON = "ia.push.on";
const SEEN = "ia.alerts.seen";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1/alerts/${path}`, { ...init, headers: { "content-type": "application/json" } });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
  if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`);
  return body as T;
}

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "medium" });

function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64u.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function describe(r: Rule): string {
  const p = r.params;
  switch (r.kind) {
    case "price":
      return `price ${p.op === "below" ? "at or below" : "at or above"} ${String(p.level)}`;
    case "indicator_cross":
      return p.indicator === "rsi"
        ? `RSI ${String(p.period)} crosses ${p.direction === "up" ? "above" : "below"} ${String(p.level)}`
        : p.indicator === "macd"
          ? `MACD 12 26 9 crosses ${p.direction === "up" ? "up" : "down"}`
          : `EMA ${String(p.fast)} crosses ${p.direction === "up" ? "above" : "below"} EMA ${String(p.slow)}`;
    case "pattern":
      return `new ${p.dir === "bull" ? "bullish" : p.dir === "bear" ? "bearish" : "any"} event in ${(p.layers as string[]).join(", ")}`;
    case "wave_invalidation":
      return `${String(p.degree)} wave count invalidated by a close`;
    default:
      return "engine-only verdict bias changes";
  }
}

export function AlertsPanel() {
  const sel = useDashboard((s) => s.selected);
  const tf = useDashboard((s) => s.tf);
  const [rules, setRules] = useState<Rule[]>([]);
  const [events, setEvents] = useState<AlertEvent[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pushOn, setPushOn] = useState(false);

  const [kind, setKind] = useState("price");
  const [timeframe, setTimeframe] = useState<string>(tf);
  const [op, setOp] = useState("above");
  const [level, setLevel] = useState("");
  const [indicator, setIndicator] = useState("rsi");
  const [direction, setDirection] = useState("up");
  const [rsiLevel, setRsiLevel] = useState("70");
  const [fast, setFast] = useState("9");
  const [slow, setSlow] = useState("21");
  const [dir, setDir] = useState("any");
  const [degree, setDegree] = useState("intermediate");
  const [repeat, setRepeat] = useState("once");

  const load = useCallback(async () => {
    try {
      const [r, e, s] = await Promise.all([api<{ rules: Rule[] }>("rules"), api<{ events: AlertEvent[] }>("events?limit=50"), api<Status>("status")]);
      setRules(r.rules);
      setEvents(e.events);
      setStatus(s);
      localStorage.setItem(SEEN, String(e.events[0]?.id ?? 0));
      setError(null);
    } catch (err) {
      setError(err instanceof TypeError ? "The alert service is unreachable. Existing alerts may still run." : "The alert service could not load rules and delivery status.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load
    void load();
    setPushOn(localStorage.getItem(PUSH_ON) === "1");
    const id = setInterval(() => void load(), 15_000);
    return () => clearInterval(id);
  }, [load]);

  const create = async (): Promise<void> => {
    setError(null);
    const params: Record<string, unknown> =
      kind === "price"
        ? { op, level: Number(level) }
        : kind === "indicator_cross"
          ? indicator === "rsi"
            ? { indicator, direction, level: Number(rsiLevel) }
            : indicator === "ma"
              ? { indicator, direction, fast: Number(fast), slow: Number(slow) }
              : { indicator, direction }
          : kind === "pattern"
            ? { dir }
            : kind === "wave_invalidation"
              ? { degree }
              : {};
    try {
      await api("rules", { method: "POST", body: JSON.stringify({ kind, venue: sel.venue, symbol: sel.symbol, timeframe, params, repeat }) });
      setNote("Alert created. It is checked every 30 seconds while the web server is running.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the alert.");
    }
  };

  const togglePush = async (): Promise<void> => {
    setError(null);
    setNote(null);
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser does not support Web Push.");
      const reg = await navigator.serviceWorker.register("/alerts/sw.js", {scope:"/alerts/",updateViaCache:"none"});
      // The document may be outside the push worker's intentionally narrow scope.
      if (!reg.active) {
        const pending=reg.installing ?? reg.waiting;
        if (!pending) throw new Error("The notification worker could not start.");
        await new Promise<void>((resolve,reject)=>{
          const finish=()=>{
            clearTimeout(timer);
            pending.removeEventListener("statechange",check);
            if (pending.state==="activated") resolve();
            else reject(new Error("The notification worker could not start."));
          };
          const check=()=>{if (["activated","redundant"].includes(pending.state)) finish();};
          const timer=setTimeout(finish,10000);
          pending.addEventListener("statechange",check);
          check();
        });
      }
      const legacy=await navigator.serviceWorker.getRegistration("/");
      const existing = await reg.pushManager.getSubscription() ??
        (legacy?.active?.scriptURL===location.origin+"/sw.js" ? await legacy.pushManager.getSubscription() : null);
      if (pushOn && existing) {
        await api("push/unsubscribe", { method: "POST", body: JSON.stringify(existing.toJSON()) });
        await existing.unsubscribe();
        localStorage.removeItem(PUSH_ON);
        setPushOn(false);
        setNote("Browser push is off.");
      } else {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") throw new Error("Notifications are blocked for this site. Allow them in the browser's site settings.");
        const st = status ?? (await api<Status>("status"));
        const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(st.vapid_public_key) }));
        await api("push/subscribe", { method: "POST", body: JSON.stringify(sub.toJSON()) });
        localStorage.setItem(PUSH_ON, "1");
        setPushOn(true);
        setNote("Browser push is on. Press Send test to check it reaches this browser.");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Browser push failed.");
    }
  };

  const sendTest = async (): Promise<void> => {
    setError(null);
    try {
      const r = await api<{ delivered: { push: Record<string, number>; telegram: string } }>("test", { method: "POST" });
      const p = Object.entries(r.delivered.push).map(([k, v]) => `${v} ${k}`).join(", ") || "no subscribed browser";
      setNote(`Test sent. Browser push: ${p}. Telegram: ${r.delivered.telegram}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test failed.");
    }
  };

  const patch = (id: string, body: object): Promise<void> => api(`rules/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then(load).catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed."));

  return (
    <div className="ai">
      <p className="ai-lede">
        Alerts are checked on the server every 30 seconds, on closed bars for indicators, patterns and waves. They appear here and in the header, and can also reach your browser
        (Web Push) and Telegram. Nothing is checked while the web server is stopped.
      </p>
      {error ? (
        <p className="vd-error" role="alert">
          {error} <button type="button" className="ai-btn" onClick={()=>void load()}>Retry status</button>
        </p>
      ) : null}
      {note ? (
        <p className="ai-sub" role="status">
          {note}
        </p>
      ) : null}

      <section className="ai-block" aria-labelledby="delivery-title">
        <h2 id="delivery-title">Where alerts go</h2>
        <ul className="al-channels">
          <li>
            <strong>In the app</strong>: always on. New alerts show in the header and below.
          </li>
          <li>
            <strong>Browser push</strong>: {pushOn ? "on for this browser" : "off"} · {status?.push_subscriptions ?? 0} subscribed browser{status?.push_subscriptions === 1 ? "" : "s"}.{" "}
            <button type="button" className="ai-btn" onClick={() => void togglePush()}>
              {pushOn ? "Turn off" : "Turn on"}
            </button>
          </li>
          <li>
            <strong>Telegram</strong>: {status?.telegram_configured ? "configured on the server" : "not configured (optional: set IA_TELEGRAM_BOT_TOKEN and IA_TELEGRAM_CHAT_ID)"}.
          </li>
        </ul>
        <p className="ai-sub">Browser subscriptions are stored in the API database. Browser Push sends an encrypted alert payload. Turn it off here and revoke notification permission in your browser to stop delivery. Telegram receives the alert text when configured. <a href="/privacy">Privacy and retention</a></p>
        <div className="ai-actions">
          <button type="button" className="ai-btn" onClick={() => void sendTest()}>
            Send test alert
          </button>
        </div>
      </section>

      <section className="ai-block" aria-labelledby="new-title">
        <h2 id="new-title">New alert for {sel.symbol}</h2>
        <p className="ai-sub">
          Market: {sel.symbol} on {sel.venue}. Change the symbol on the dashboard to alert on another market.
        </p>
        <form
          className="ai-form"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label>
            <span>Condition</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(KINDS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Timeframe</span>
            <select value={timeframe} onChange={(e) => setTimeframe(e.target.value)}>
              {TFS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          {kind === "price" ? (
            <>
              <label>
                <span>When price is</span>
                <select value={op} onChange={(e) => setOp(e.target.value)}>
                  <option value="above">at or above</option>
                  <option value="below">at or below</option>
                </select>
              </label>
              <label>
                <span>Level</span>
                <input value={level} onChange={(e) => setLevel(e.target.value)} inputMode="decimal" required />
              </label>
            </>
          ) : null}
          {kind === "indicator_cross" ? (
            <>
              <label>
                <span>Indicator</span>
                <select value={indicator} onChange={(e) => setIndicator(e.target.value)}>
                  <option value="rsi">RSI 14 crosses a level</option>
                  <option value="macd">MACD 12 26 9 crosses its signal</option>
                  <option value="ma">EMA fast crosses EMA slow</option>
                </select>
              </label>
              <label>
                <span>Direction</span>
                <select value={direction} onChange={(e) => setDirection(e.target.value)}>
                  <option value="up">upward</option>
                  <option value="down">downward</option>
                </select>
              </label>
              {indicator === "rsi" ? (
                <label>
                  <span>RSI level</span>
                  <input value={rsiLevel} onChange={(e) => setRsiLevel(e.target.value)} inputMode="decimal" />
                </label>
              ) : null}
              {indicator === "ma" ? (
                <>
                  <label>
                    <span>Fast EMA</span>
                    <input value={fast} onChange={(e) => setFast(e.target.value)} inputMode="numeric" />
                  </label>
                  <label>
                    <span>Slow EMA</span>
                    <input value={slow} onChange={(e) => setSlow(e.target.value)} inputMode="numeric" />
                  </label>
                </>
              ) : null}
            </>
          ) : null}
          {kind === "pattern" ? (
            <label>
              <span>Direction</span>
              <select value={dir} onChange={(e) => setDir(e.target.value)}>
                <option value="any">any</option>
                <option value="bull">bullish only</option>
                <option value="bear">bearish only</option>
              </select>
            </label>
          ) : null}
          {kind === "wave_invalidation" ? (
            <label>
              <span>Wave degree</span>
              <select value={degree} onChange={(e) => setDegree(e.target.value)}>
                <option value="minor">minor</option>
                <option value="intermediate">intermediate</option>
                <option value="major">major</option>
              </select>
            </label>
          ) : null}
          {kind === "verdict_change" ? <small>Compares the engine-only verdict (no model, no live order-book sample) with its last value.</small> : null}
          <label>
            <span>Repeat</span>
            <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
              <option value="once">fire once, then turn off</option>
              <option value="every">fire every time it happens</option>
            </select>
          </label>
          <div className="ai-actions">
            <button type="submit" className="ai-btn" data-primary>
              Create alert
            </button>
          </div>
        </form>
      </section>

      <section className="ai-block" aria-labelledby="rules-title">
        <h2 id="rules-title">Your alerts</h2>
        {rules.length === 0 ? <p className="ai-empty">No alerts yet.</p> : null}
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Saved alert rules table">
          <table className="ai-table" hidden={rules.length === 0}>
            <thead>
              <tr>
                <th scope="col">Market</th>
                <th scope="col">Condition</th>
                <th scope="col">Fired</th>
                <th scope="col">State</th>
                <th scope="col">
                  <span className="vh">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    {r.symbol} · {r.venue} · {r.timeframe}
                  </th>
                  <td>
                    {KINDS[r.kind]}: {describe(r)}
                    {r.repeat === "every" ? " (every time)" : ""}
                  </td>
                  <td>{r.fired_count ? `${r.fired_count}× · last ${when(r.last_fired_at ?? 0)}` : "never"}</td>
                  <td>{r.enabled ? "watching" : "off"}</td>
                  <td>
                    <button type="button" className="ai-btn" onClick={() => void patch(r.id, { enabled: !r.enabled })}>
                      {r.enabled ? "Turn off" : "Turn on"}
                    </button>{" "}
                    <button type="button" className="ai-btn" data-danger onClick={() => void api(`rules/${r.id}`, { method: "DELETE" }).then(load)} aria-label={`Delete alert ${r.label}`}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ai-block" aria-labelledby="hist-title">
        <h2 id="hist-title">Fired alerts</h2>
        {events.length === 0 ? <p className="ai-empty">Nothing has fired yet.</p> : null}
        <ul className="al-events">
          {events.map((e) => (
            <li key={e.id}>
              <strong>{e.title}</strong>
              <span>{e.body}</span>
              <small>
                {when(e.at)} · push {Object.entries(e.delivered.push ?? {}).map(([k, v]) => `${v} ${k}`).join(", ") || "none"} · Telegram {e.delivered.telegram ?? "off"}
              </small>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
