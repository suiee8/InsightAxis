"use client";

import { useCallback, useEffect, useState } from "react";
import { EnvImport, PrivacyNote, TaskChains, UsagePanel } from "./AiLimits";
import { api, type EnvKey, type StatusView, type UsageView } from "./ai-api";

interface Check {
  status: "verified" | "unverified";
  source: string;
  note: string;
}

interface Preset {
  id: string;
  name: string;
  protocol: string;
  base_url: string;
  auth: string;
  key_required: boolean;
  local: boolean;
  fields: { id: string; label: string; required: boolean; placeholder: string; help: string; default: string }[];
  notes: string;
  verified: boolean;
  unverified_checks: string[];
  checks: Record<string, Check>;
  docs_checked: string;
}

interface TestCheck {
  id: string;
  status: "passed" | "failed" | "skipped";
  detail: string;
  ms: number | null;
}

interface Provider {
  id: string;
  label: string;
  preset: string;
  base_url: string;
  fields: Record<string, string>;
  model: string;
  enabled: boolean;
  key_set: boolean;
  tool_calling_enabled: boolean;
  tool_calling_eligible: boolean;
  last_test: { at: number; ok: boolean; tool_check_passed: boolean; json_check_passed?: boolean; model: string; checks: TestCheck[] } | null;
  tested_ok: boolean;
  unverified_checks: string[];
  rpm: number | null;
  rpd: number | null;
  tpd: number | null;
  task_models: Record<string, string>;
}

const CHECK_NAME: Record<string, string> = { base_url: "base URL", auth: "auth header", models: "model list", chat: "chat endpoint" };
const STEP_NAME: Record<string, string> = { models: "Model list", chat: "Chat answer", json: "JSON answer", tools: "Tool calling", context: "Long context", key: "Saved key" };

const when = (t: number): string => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export function AiSettings() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [masterFrom, setMasterFrom] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusView | null>(null);
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [envKeys, setEnvKeys] = useState<EnvKey[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);

  const reload = useCallback(async () => {
    try {
      const [p, q, st, us, ev] = await Promise.all([
        api<{ presets: Preset[] }>("presets"),
        api<{ providers: Provider[] }>("providers"),
        api<StatusView>("status"),
        api<UsageView>("usage"),
        api<{ keys: EnvKey[] }>("env"),
      ]);
      setPresets(p.presets);
      setProviders(q.providers);
      setMasterFrom(st.master_secret);
      setStatus(st);
      setUsage(us);
      setEnvKeys(ev.keys);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load settings.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load
    void reload();
  }, [reload]);

  const move = async (i: number, d: -1 | 1): Promise<void> => {
    const ids = providers.map((p) => p.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
    try {
      const r = await api<{ providers: Provider[] }>("chain", { method: "PUT", body: JSON.stringify({ order: ids }) });
      setProviders(r.providers);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reorder.");
    }
  };

  return (
    <div className="ai">
      <p className="ai-lede">
        Bring your own key. Keys are encrypted on the server and never sent back to the browser: after you save one, this page can only tell you that a key is set.
        Nothing is selected for you, and nothing is marked as working until <strong>Test connection</strong> has succeeded with your key.
      </p>
      {masterFrom === "generated" ? (
        <p className="ai-warn" role="note">
          <strong>IA_MASTER_SECRET is not set.</strong> Saved keys are encrypted with a random secret kept in the data directory beside the database, so a copied data
          volume would expose them. Set <code>IA_MASTER_SECRET</code> (see <code>.env.example</code> for a command that makes one) and restart.
        </p>
      ) : null}
      {error ? (
        <p className="vd-error" role="alert">
          {error}
        </p>
      ) : null}

      {!loaded ? <p className="ai-sub loading-block">Loading…</p> : null}
      {loaded ? <PrivacyNote /> : null}
      <section aria-labelledby="chain-title" className="ai-block" hidden={!loaded}>
        <div className="ai-head">
          <h2 id="chain-title">Providers, in fallback order</h2>
          <button type="button" className="ai-btn" onClick={() => setEditing("new")}>
            Add provider
          </button>
        </div>
        <p className="ai-sub">
          The verdict is written by the first enabled provider that answers. If it fails, the next one is tried. If all fail, or none is set up, the verdict is built from the
          engines alone.
        </p>
        {editing === "new" ? (
          <ProviderForm
            presets={presets}
            onDone={async (changed) => {
              setEditing(null);
              if (changed) await reload();
            }}
          />
        ) : null}
        {loaded && providers.length === 0 && editing !== "new" ? <p className="ai-empty">No providers yet. The verdict will be built from the engines alone.</p> : null}
        <ol className="ai-list">
          {providers.map((p, i) => (
            <li key={p.id}>
              <ProviderCard
                p={p}
                preset={presets.find((x) => x.id === p.preset)}
                presets={presets}
                index={i}
                count={providers.length}
                editing={editing === p.id}
                onEdit={(on) => setEditing(on ? p.id : null)}
                onMove={(d) => void move(i, d)}
                onChanged={reload}
              />
            </li>
          ))}
        </ol>
      </section>

      {loaded ? <UsagePanel usage={usage} onChanged={reload} /> : null}
      {loaded ? <TaskChains status={status} providers={providers.map((p) => ({ id: p.id, label: p.label }))} onChanged={reload} /> : null}
      {loaded ? <EnvImport keys={envKeys} onChanged={reload} /> : null}

      <section aria-labelledby="presets-title" className="ai-block" hidden={!loaded}>
        <h2 id="presets-title">Preset documentation check</h2>
        <p className="ai-sub">
          Each preset&rsquo;s base URL, auth header, model-list endpoint and chat endpoint were compared with the provider&rsquo;s own documentation on{" "}
          {presets[0]?.docs_checked ?? "the date shown"}. This is a reading of documentation, not a live call. No preset is known to work until you run Test connection with your own key.
        </p>
        <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Table (scrolls sideways when it is wider than the screen)">
          <table className="ai-table">
            <thead>
              <tr>
                <th scope="col">Preset</th>
                <th scope="col">Base URL</th>
                <th scope="col">Auth</th>
                <th scope="col">Model list</th>
                <th scope="col">Chat</th>
              </tr>
            </thead>
            <tbody>
              {presets.map((pr) => (
                <tr key={pr.id}>
                  <th scope="row">{pr.name}</th>
                  {["base_url", "auth", "models", "chat"].map((c) => (
                    <td key={c} data-status={pr.checks[c]?.status} title={pr.checks[c]?.note || pr.checks[c]?.source}>
                      {pr.checks[c]?.status === "verified" ? "documented" : "unverified"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ProviderCard(props: {
  p: Provider;
  preset: Preset | undefined;
  presets: Preset[];
  index: number;
  count: number;
  editing: boolean;
  onEdit: (on: boolean) => void;
  onMove: (d: -1 | 1) => void;
  onChanged: () => Promise<void>;
}) {
  const { p, preset } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [models, setModels] = useState<string[] | null>(null);

  const act = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy(name);
    setErr(null);
    try {
      await fn();
      await props.onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
    } finally {
      setBusy(null);
    }
  };
  const patch = (body: object): Promise<unknown> => api(`providers/${p.id}`, { method: "PATCH", body: JSON.stringify(body) });
  const canTools = Boolean(p.last_test?.ok && p.last_test.tool_check_passed);

  return (
    <article className="ai-card" data-enabled={p.enabled}>
      <header className="ai-card-head">
        <div>
          <h3>{p.label}</h3>
          <p className="ai-meta">
            {preset?.name ?? p.preset} · {p.model || "no model chosen"}
            {p.task_models.chat ? ` · chat: ${p.task_models.chat}` : ""}
            {p.task_models.verdict ? ` · verdicts: ${p.task_models.verdict}` : ""}
          </p>
          {p.rpm || p.rpd || p.tpd ? (
            <p className="ai-meta" data-testid="limits-line">
              Limits: {[p.rpm ? `${p.rpm}/min` : "", p.rpd ? `${p.rpd.toLocaleString("en-US")}/day` : "", p.tpd ? `${p.tpd.toLocaleString("en-US")} tokens/day` : ""].filter(Boolean).join(", ")}
            </p>
          ) : null}
        </div>
        <div className="ai-badges">
          {preset && !preset.verified ? (
            <span className="ai-badge" data-kind="warn" title={preset.unverified_checks.map((c) => `${CHECK_NAME[c]}: ${preset.checks[c]?.note}`).join(" ")}>
              Unverified preset: {preset.unverified_checks.map((c) => CHECK_NAME[c]).join(", ")}
            </span>
          ) : null}
          <span className="ai-badge" data-kind={p.key_set ? "ok" : "off"}>
            {p.key_set ? "Key saved" : preset?.key_required === false ? "No key needed" : "No key"}
          </span>
          {p.tested_ok && p.last_test ? (
            <span className="ai-badge" data-kind="ok">
              Tested OK {when(p.last_test.at)}
            </span>
          ) : p.last_test ? (
            <span className="ai-badge" data-kind="bad">
              Test failed {when(p.last_test.at)}
            </span>
          ) : (
            <span className="ai-badge" data-kind="off">
              Not tested
            </span>
          )}
        </div>
      </header>

      {p.last_test ? (
        <ul className="ai-steps" aria-label="Last test results">
          {p.last_test.checks.map((c) => (
            <li key={c.id} data-status={c.status}>
              <span className="ai-step-name">{STEP_NAME[c.id] ?? c.id}</span>
              <span className="ai-step-status">{c.status}</span>
              <span className="ai-step-detail">{c.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {err ? (
        <p className="vd-error" role="alert">
          {err}
        </p>
      ) : null}

      <div className="ai-actions">
        <button type="button" className="ai-btn" disabled={busy !== null} onClick={() => void act("test", () => api(`providers/${p.id}/test`, { method: "POST" }))}>
          {busy === "test" ? "Testing…" : "Test connection"}
        </button>
        <button
          type="button"
          className="ai-btn"
          disabled={busy !== null}
          title="Hides one fact in about 6,000 tokens of text and asks for it. Uses that many tokens of your quota."
          onClick={() => void act("context", () => api(`providers/${p.id}/test`, { method: "POST", body: JSON.stringify({ context_tokens: 6000 }) }))}
        >
          {busy === "context" ? "Testing…" : "Test long context"}
        </button>
        <label className="ai-check">
          <input type="checkbox" checked={p.enabled} disabled={busy !== null} onChange={(e) => void act("enable", () => patch({ enabled: e.target.checked }))} />
          Enabled
        </label>
        <label className="ai-check" title={canTools ? "Let the model request tools itself" : "Available after Test connection passes the tool-calling check"}>
          <input
            type="checkbox"
            checked={p.tool_calling_enabled}
            disabled={busy !== null || !canTools}
            onChange={(e) => void act("tools", () => patch({ tool_calling_enabled: e.target.checked }))}
          />
          Model-driven tool calling
        </label>
        <button type="button" className="ai-btn" onClick={() => props.onEdit(!props.editing)} aria-expanded={props.editing}>
          {props.editing ? "Close" : "Edit"}
        </button>
        <button type="button" className="ai-btn" disabled={props.index === 0} onClick={() => props.onMove(-1)} aria-label={`Move ${p.label} up`}>
          Up
        </button>
        <button type="button" className="ai-btn" disabled={props.index === props.count - 1} onClick={() => props.onMove(1)} aria-label={`Move ${p.label} down`}>
          Down
        </button>
        <button
          type="button"
          className="ai-btn"
          data-danger
          disabled={busy !== null}
          onClick={() => {
            if (window.confirm(`Remove ${p.label}? Its saved key is deleted.`)) void act("remove", () => api(`providers/${p.id}`, { method: "DELETE" }));
          }}
        >
          Remove
        </button>
      </div>

      {props.editing ? (
        <ProviderForm
          presets={props.presets}
          existing={p}
          models={models}
          onLoadModels={async () => {
            try {
              setModels((await api<{ models: string[] }>(`providers/${p.id}/models`)).models);
              setErr(null);
            } catch (e) {
              setErr(e instanceof Error ? e.message : "Could not load models.");
            }
          }}
          onDone={async (changed) => {
            props.onEdit(false);
            if (changed) await props.onChanged();
          }}
        />
      ) : null}
    </article>
  );
}

function ProviderForm(props: {
  presets: Preset[];
  existing?: Provider;
  models?: string[] | null;
  onLoadModels?: () => Promise<void>;
  onDone: (changed: boolean) => Promise<void>;
}) {
  const ex = props.existing;
  const [presetId, setPresetId] = useState(ex?.preset ?? "");
  const preset = props.presets.find((p) => p.id === presetId);
  const [label, setLabel] = useState(ex?.label ?? "");
  const [model, setModel] = useState(ex?.model ?? "");
  const [baseUrl, setBaseUrl] = useState(ex?.base_url ?? "");
  const [fields, setFields] = useState<Record<string, string>>(ex?.fields ?? {});
  const [key, setKey] = useState("");
  const [rpm, setRpm] = useState(ex?.rpm ? String(ex.rpm) : "");
  const [rpd, setRpd] = useState(ex?.rpd ? String(ex.rpd) : "");
  const [tpd, setTpd] = useState(ex?.tpd ? String(ex.tpd) : "");
  const [chatModel, setChatModel] = useState(ex?.task_models.chat ?? "");
  const [verdictModel, setVerdictModel] = useState(ex?.task_models.verdict ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const limit = (s: string, name: string): number | null => {
    const t = s.trim().replace(/[,_ ]/g, "");
    if (t === "") return null;
    if (!/^\d+$/.test(t) || Number(t) < 1) throw new Error(`${name} must be a whole number of 1 or more, or empty for no limit.`);
    return Number(t);
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    setErr(null);
    try {
      const extra = {
        rpm: limit(rpm, "Requests per minute"),
        rpd: limit(rpd, "Requests per day"),
        tpd: limit(tpd, "Tokens per day"),
        task_models: { ...(chatModel.trim() ? { chat: chatModel.trim() } : {}), ...(verdictModel.trim() ? { verdict: verdictModel.trim() } : {}) },
      };
      if (ex) {
        const body: Record<string, unknown> = { label: label || undefined, model, fields: preset?.fields.length ? fields : undefined, ...extra };
        if (baseUrl && baseUrl !== ex.base_url) body.base_url = baseUrl;
        if (key) body.key = key;
        await api(`providers/${ex.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await api("providers", {
          method: "POST",
          body: JSON.stringify({ preset: presetId, label: label || undefined, model, base_url: baseUrl || undefined, fields, key: key || undefined, ...extra }),
        });
      }
      setKey(""); // the key leaves the page state as soon as it is saved
      await props.onDone(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  const listId = `models-${ex?.id ?? "new"}`;
  return (
    <form
      className="ai-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label>
        <span>Provider preset</span>
        <select
          value={presetId}
          disabled={Boolean(ex)}
          onChange={(e) => {
            setPresetId(e.target.value);
            setFields({});
            setBaseUrl("");
          }}
          required
        >
          <option value="" disabled>
            Choose a provider
          </option>
          {props.presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.verified ? "" : " (unverified preset)"}
            </option>
          ))}
        </select>
      </label>
      {preset ? (
        <>
          {preset.notes ? <p className="ai-sub">{preset.notes}</p> : null}
          {!preset.verified ? (
            <p className="ai-warn" role="note">
              Unverified in the provider&rsquo;s documentation: {preset.unverified_checks.map((c) => `${CHECK_NAME[c]} (${preset.checks[c]?.note})`).join("; ")} Run Test connection to find out
              whether it works.
            </p>
          ) : null}
          <label>
            <span>Name</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={preset.name} maxLength={60} />
          </label>
          {preset.fields.map((f) => (
            <label key={f.id}>
              <span>{f.label}</span>
              <input
                value={fields[f.id] ?? f.default}
                onChange={(e) => setFields({ ...fields, [f.id]: e.target.value })}
                placeholder={f.placeholder}
                required={f.required}
                spellCheck={false}
              />
              {f.help ? <small>{f.help}</small> : null}
            </label>
          ))}
          <label>
            <span>Base URL</span>
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={preset.base_url || "https://…/v1"} spellCheck={false} required={preset.id === "custom"} />
            <small>Leave empty to use the preset address. https only, except localhost.</small>
          </label>
          <label>
            <span>{preset.key_required ? "API key" : "API key (optional)"}</span>
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={ex?.key_set ? "A key is saved. Type to replace it." : "Paste your key"}
              autoComplete="new-password"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
            />
            <small>Write-only. It is encrypted on the server and cannot be read back.</small>
          </label>
          <label>
            <span>Model</span>
            <input value={model} onChange={(e) => setModel(e.target.value)} list={listId} placeholder="Model name" spellCheck={false} />
            {props.models ? (
              <datalist id={listId}>
                {props.models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            ) : null}
            {ex && props.onLoadModels ? (
              <small>
                <button type="button" className="ai-link" onClick={() => void props.onLoadModels?.()}>
                  Load the model list from the provider
                </button>
                {props.models ? ` ${props.models.length} models loaded; type to filter.` : ""}
              </small>
            ) : (
              <small>You can load the provider&rsquo;s model list after saving, or type a name.</small>
            )}
          </label>
          <fieldset className="ai-fieldset">
            <legend>Other models for one task (optional)</legend>
            <label>
              <span>Model for verdicts</span>
              <input value={verdictModel} onChange={(e) => setVerdictModel(e.target.value)} list={listId} placeholder={model || "same as above"} spellCheck={false} />
              <small>Test connection checks this model. Changing it clears the test result.</small>
            </label>
            <label>
              <span>Model for chat</span>
              <input value={chatModel} onChange={(e) => setChatModel(e.target.value)} list={listId} placeholder={model || "same as above"} spellCheck={false} />
              <small>Not tested on its own.</small>
            </label>
          </fieldset>
          <fieldset className="ai-fieldset">
            <legend>Rate limits from this provider&rsquo;s terms (optional)</legend>
            <label>
              <span>Requests per minute</span>
              <input value={rpm} onChange={(e) => setRpm(e.target.value)} inputMode="numeric" placeholder="no limit" />
            </label>
            <label>
              <span>Requests per day</span>
              <input value={rpd} onChange={(e) => setRpd(e.target.value)} inputMode="numeric" placeholder="no limit" />
            </label>
            <label>
              <span>Tokens per day</span>
              <input value={tpd} onChange={(e) => setTpd(e.target.value)} inputMode="numeric" placeholder="no limit" />
            </label>
            <small>When a provider is at one of these, it is skipped and the next provider is tried. InsightAxis does not know your plan&rsquo;s real limits; enter them from the provider&rsquo;s page.</small>
          </fieldset>
        </>
      ) : null}
      {err ? (
        <p className="vd-error" role="alert">
          {err}
        </p>
      ) : null}
      <div className="ai-actions">
        <button type="submit" className="ai-btn" data-primary disabled={saving || !preset}>
          {saving ? "Saving…" : ex ? "Save changes" : "Save provider"}
        </button>
        <button type="button" className="ai-btn" onClick={() => void props.onDone(false)}>
          Cancel
        </button>
        {ex?.key_set ? (
          <button
            type="button"
            className="ai-btn"
            data-danger
            onClick={() => {
              if (window.confirm("Delete the saved key?")) {
                void api(`providers/${ex.id}`, { method: "PATCH", body: JSON.stringify({ clear_key: true }) })
                  .then(() => props.onDone(true))
                  .catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed."));
              }
            }}
          >
            Delete saved key
          </button>
        ) : null}
      </div>
      {ex ? <p className="ai-sub">Changing the key, model or address clears the test result and turns tool calling off until you test again.</p> : null}
    </form>
  );
}
