"use client";

import { useState } from "react";
import { api, TASKS, type EnvKey, type StatusView, type UsageView } from "./ai-api";

const n = (x: number | null | undefined): string => (x === null || x === undefined ? "no limit" : x.toLocaleString("en-US"));

/** What leaves this machine, said once and plainly. */
export function PrivacyNote() {
  return (
    <section aria-labelledby="privacy-title" className="ai-block">
      <h2 id="privacy-title">What is sent to a provider</h2>
      <ul className="ai-plain">
        <li>
          <strong>Writing a verdict:</strong> the analysis packet. That is the market name, timeframe, the measured facts (prices, indicator values, patterns, levels, the plan) and the instructions. It is
          market data and software output, not your data.
        </li>
        <li>
          <strong>Chat:</strong> the same facts of the verdict you are asking about, plus the messages you type in that chat (the last 12 turns).
        </li>
        <li>
          <strong>Test connection:</strong> a few fixed test sentences. The long-context check sends a page of filler text.
        </li>
        <li>
          <strong>Never sent:</strong> your account equity (it stays in this browser) or risk percentage (used by the local paper-risk API), your saved layouts and alerts, your other verdicts, and any API key but the one for the provider being called.
        </li>
        <li>
          Your key goes only to the address you configured for that provider, in its auth header. It is encrypted at rest and cannot be read back, not even by this page. Providers have their own retention and
          training policies; read them before you use one with data you care about.
        </li>
      </ul>
    </section>
  );
}

/** Today's use against the limits, and the daily budgets. */
export function UsagePanel({ usage, onChanged }: { usage: UsageView | null; onChanged: () => Promise<void> }) {
  const [req, setReq] = useState<string | null>(null);
  const [tok, setTok] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!usage) return null;
  const rq = req ?? (usage.budgets.daily_requests === null ? "" : String(usage.budgets.daily_requests));
  const tk = tok ?? (usage.budgets.daily_tokens === null ? "" : String(usage.budgets.daily_tokens));
  const parse = (s: string): number | null | "bad" => {
    const t = s.trim().replace(/[,_ ]/g, "");
    if (t === "") return null;
    return /^\d+$/.test(t) ? Number(t) : "bad";
  };
  const save = async (): Promise<void> => {
    const a = parse(rq);
    const b = parse(tk);
    if (a === "bad" || b === "bad") {
      setErr("Use whole numbers, or leave a box empty for no limit.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await api("budgets", { method: "PUT", body: JSON.stringify({ daily_requests: a, daily_tokens: b }) });
      setReq(null);
      setTok(null);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };
  const pct = (used: number, cap: number | null): string => (cap ? `${Math.min(100, Math.round((used / cap) * 100))}%` : "0%");
  return (
    <section aria-labelledby="usage-title" className="ai-block" data-testid="usage">
      <h2 id="usage-title">Limits and daily budgets</h2>
      <p className="ai-sub">
        Nothing is sent once a limit is reached. A provider at its own limit is skipped and the next one is tried; when a daily budget is used up, no provider is called until 00:00 UTC. Every request
        counts, including ones that fail and each step of Test connection. Automatic re-analysis is not built, so nothing here is spent unless you press a button.
      </p>
      <dl className="ai-meters">
        <div>
          <dt>Requests today ({usage.day} UTC)</dt>
          <dd>
            <span data-testid="used-requests">{usage.used.requests.toLocaleString("en-US")}</span> of {n(usage.budgets.daily_requests)}
          </dd>
          <dd className="ai-bar" aria-hidden="true">
            <span style={{ width: pct(usage.used.requests, usage.budgets.daily_requests) }} />
          </dd>
        </div>
        <div>
          <dt>Tokens today</dt>
          <dd>
            <span data-testid="used-tokens">{usage.used.tokens.toLocaleString("en-US")}</span> of {n(usage.budgets.daily_tokens)}
            {usage.tokens_estimated ? ` (${usage.tokens_estimated.toLocaleString("en-US")} of them estimated)` : ""}
          </dd>
          <dd className="ai-bar" aria-hidden="true">
            <span style={{ width: pct(usage.used.tokens, usage.budgets.daily_tokens) }} />
          </dd>
        </div>
      </dl>
      <form
        className="ai-form ai-inline"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          <span>Daily request budget</span>
          <input value={rq} onChange={(e) => setReq(e.target.value)} inputMode="numeric" placeholder="no limit" />
        </label>
        <label>
          <span>Daily token budget</span>
          <input value={tk} onChange={(e) => setTok(e.target.value)} inputMode="numeric" placeholder="no limit" />
        </label>
        <div className="ai-actions">
          <button type="submit" className="ai-btn" disabled={busy}>
            {busy ? "Saving…" : "Save budgets"}
          </button>
        </div>
        <small>Empty means no limit. Tokens are the provider&rsquo;s own count when it sends one, otherwise four characters per token.</small>
      </form>
      {err ? (
        <p className="vd-error" role="alert">
          {err}
        </p>
      ) : null}
      {usage.providers.length ? (
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Use and limits per provider">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col">Requests today</th>
                <th scope="col">Failed</th>
                <th scope="col">Tokens today</th>
                <th scope="col">Last minute</th>
                <th scope="col">Per minute</th>
                <th scope="col">Per day</th>
                <th scope="col">Tokens per day</th>
              </tr>
            </thead>
            <tbody>
              {usage.providers.map((p) => (
                <tr key={p.id}>
                  <th scope="row">{p.label}</th>
                  <td>{p.requests}</td>
                  <td>{p.failures}</td>
                  <td>{p.tokens.toLocaleString("en-US")}</td>
                  <td>{p.last_minute}</td>
                  <td>{n(p.rpm)}</td>
                  <td>{n(p.rpd)}</td>
                  <td>{n(p.tpd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

/** Each task can have its own provider order. Without one it uses the provider order above. */
export function TaskChains({ status, providers, onChanged }: { status: StatusView | null; providers: { id: string; label: string }[]; onChanged: () => Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  if (!status || providers.length === 0) return null;
  const put = async (task: string, order: string[] | null): Promise<void> => {
    try {
      await api(`chains/${task}`, { method: "PUT", body: JSON.stringify({ order }) });
      setErr(null);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    }
  };
  return (
    <section aria-labelledby="chains-title" className="ai-block">
      <h2 id="chains-title">Fallback order per task</h2>
      <p className="ai-sub">
        By default every task uses the provider order above. Give a task its own order to keep, for example, a fast cheap model for chat and a stronger one for verdicts. A provider left out of a task&rsquo;s
        order is not used for it. Test connection checks the model used for verdicts; a separate chat model is not tested on its own.
      </p>
      {err ? (
        <p className="vd-error" role="alert">
          {err}
        </p>
      ) : null}
      {TASKS.map((t) => {
        const own = status.task_chains[t.id] ?? null;
        const order = own ?? providers.map((p) => p.id);
        const label = (id: string): string => providers.find((p) => p.id === id)?.label ?? id;
        const model = (id: string): string => status.chains[t.id]?.find((c) => c.id === id)?.model ?? "";
        const left = providers.filter((p) => !order.includes(p.id));
        return (
          <div key={t.id} className="ai-task" data-task={t.id}>
            <h3>
              {t.label} <span className="ai-meta">{own ? "own order" : "provider order"}</span>
            </h3>
            <ol className="ai-list">
              {order.map((id, i) => (
                <li key={id}>
                  <span>
                    {label(id)} {model(id) ? <span className="ai-meta">· {model(id)}</span> : null}
                  </span>
                  <span className="ai-actions">
                    <button type="button" className="ai-btn" disabled={i === 0} aria-label={`Move ${label(id)} up for ${t.label}`} onClick={() => void put(t.id, swap(order, i, i - 1))}>
                      Up
                    </button>
                    <button type="button" className="ai-btn" disabled={i === order.length - 1} aria-label={`Move ${label(id)} down for ${t.label}`} onClick={() => void put(t.id, swap(order, i, i + 1))}>
                      Down
                    </button>
                    <button type="button" className="ai-btn" aria-label={`Leave out ${label(id)} from ${t.label}`} onClick={() => void put(t.id, order.filter((x) => x !== id))}>
                      Leave out
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            {left.length ? (
              <p className="ai-sub">
                Not used for this task:{" "}
                {left.map((p) => (
                  <button key={p.id} type="button" className="ai-link" onClick={() => void put(t.id, [...order, p.id])}>
                    add {p.label}
                  </button>
                ))}
              </p>
            ) : null}
            {own ? (
              <button type="button" className="ai-btn" onClick={() => void put(t.id, null)}>
                Use the provider order
              </button>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function swap(a: string[], i: number, j: number): string[] {
  const b = [...a];
  [b[i], b[j]] = [b[j] as string, b[i] as string];
  return b;
}

/** Keys already in the API's environment can be added without typing them. The page sees names, never values. */
export function EnvImport({ keys, onChanged }: { keys: EnvKey[]; onChanged: () => Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  const [model, setModel] = useState<Record<string, string>>({});
  const found = keys.filter((k) => k.present);
  const add = async (k: EnvKey): Promise<void> => {
    try {
      await api("env/import", { method: "POST", body: JSON.stringify({ preset: k.preset, model: model[k.preset] ?? "" }) });
      setErr(null);
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not import.");
    }
  };
  return (
    <section aria-labelledby="env-title" className="ai-block">
      <h2 id="env-title">Keys already in the environment</h2>
      <p className="ai-sub">
        If you start the API with a provider&rsquo;s usual key variable set (for example <code>GROQ_API_KEY</code> or <code>HF_TOKEN</code>), you can add that provider without pasting the key. The key is read
        by the API, encrypted, and never shown here. InsightAxis does not set or store any key of its own. Only these variables are read:{" "}
        {keys.flatMap((k) => k.variables).join(", ")}.
      </p>
      {err ? (
        <p className="vd-error" role="alert">
          {err}
        </p>
      ) : null}
      {found.length === 0 ? (
        <p className="ai-empty">None of those variables is set in the API&rsquo;s environment.</p>
      ) : (
        <ul className="ai-list" data-testid="env-found">
          {found.map((k) => (
            <li key={k.preset}>
              <span>
                {k.name} <span className="ai-meta">· {k.present} is set</span>
              </span>
              {k.already_added ? (
                <span className="ai-meta">already added</span>
              ) : (
                <span className="ai-actions">
                  <input aria-label={`Model for ${k.name}`} placeholder="model name" value={model[k.preset] ?? ""} onChange={(e) => setModel({ ...model, [k.preset]: e.target.value })} spellCheck={false} />
                  <button type="button" className="ai-btn" onClick={() => void add(k)}>
                    Add {k.name}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}