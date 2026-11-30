"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { numberLabel, pctLabel, rLabel, timeLabel, type RiskModel } from "@/lib/phase12";
import { calculateRisk } from "@/lib/reference-tools";
import { CostLabel } from "./TradeCells";

const riskKey = "ia.risk.v1";
const journalKey = "ia.manual-journal.v1";
const changeEvent = "ia-local-reference-change";
const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(changeEvent, onChange);
  };
};
const empty = () => "";
function saved(key: string) {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

export function RiskCalculator({ model }: { model?: RiskModel }) {
  const snapshot = useSyncExternalStore(subscribe, () => saved(riskKey), empty);
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [equity, setEquity] = useState<string | null>(null);
  const [risk, setRisk] = useState<string | null>(null);
  let configured: { account?: string; pct?: string } = {};
  try { configured = JSON.parse(snapshot || "{}") ?? {}; } catch { /* Use the service default. */ }
  if (!model) return <section className="evidence-panel" aria-label="Risk and cost calculator"><h3>Risk and cost calculator</h3><p>Waiting for the declared risk and cost settings.</p></section>;
  const percent = Number(configured.pct);
  const accountValue = equity ?? configured.account ?? "";
  const riskValue = risk ?? String(percent > 0 && percent <= model.maximum_pct ? percent : model.default_pct);
  const fields = [
    ["Account equity", accountValue, setEquity], ["Risk per trade (%)", riskValue, setRisk],
    ["Entry", entry, setEntry], ["Stop", stop, setStop], ["Target", target, setTarget],
  ] as const;
  const result = calculateRisk({ equity: Number(accountValue), percent: Number(riskValue), entry: Number(entry), stop: Number(stop), target: Number(target) }, model);
  return <section className="evidence-panel" aria-labelledby="risk-calculator">
    <h3 id="risk-calculator">Risk and cost calculator</h3>
    <p className="ai-sub">Hypothetical input only. The cost model is {model.fee_bps} bp fee and {model.slippage_bps} bp slippage per side, fingerprint <code>{model.fingerprint}</code>. Configured risk defaults to {model.default_pct}% and is capped at {model.maximum_pct}%.</p>
    <div className="phase12-inputs">{fields.map(([label, value, change]) => (
      <label key={label}>{label}<input inputMode="decimal" value={value} onChange={(event) => change(event.target.value)} /></label>
    ))}</div>
    {result ? <>
      <p aria-live="polite"><strong>{numberLabel(result.units, 6)} units</strong> · {numberLabel(result.notional)} notional · {numberLabel(result.riskBudget)} planned stop loss including base costs. Amounts use the instrument’s quote currency.</p>
      <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Cost and breakeven estimates">
        <table className="ai-table">
          <thead><tr>{["Costs", "Target round trip", "Stop round trip", "Net target", "Net stop", "Breakeven win rate"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{result.cases.map((row) => <tr key={row.multiple}><th scope="row">{row.multiple}×</th>
            <td><CostLabel cost={row.targetCost} estimated /></td><td><CostLabel cost={row.stopCost} estimated /></td>
            <td>{rLabel(row.win)}</td><td>{rLabel(-row.loss)}</td>
            <td>{row.breakeven == null ? "Target is nonpositive after costs" : pctLabel(row.breakeven)}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="ai-sub">Breakeven assumes every trade ends at the stated target or stop. Funding, gaps and partial fills are outside this estimate.</p>
    </> : <p>Enter positive equity and prices, set risk within the cap, and place the stop and target on opposite sides of entry.</p>}
  </section>;
}

type JournalDraft = { market: string; outcome: string; r: string; tags: string; notes: string };
type JournalEntry = JournalDraft & { id: string; loggedAt: number };
const blank: JournalDraft = { market: "", outcome: "Open", r: "", tags: "", notes: "" };
const outcomes = ["Open", "Stop hit", "Target hit", "Expired", "Closed manually"];
function entries(text: string): JournalEntry[] {
  try { const value = JSON.parse(text); return Array.isArray(value) ? value : []; } catch { return []; }
}

export function TradeJournal() {
  const snapshot = useSyncExternalStore(subscribe, () => saved(journalKey), empty);
  const [draft, setDraft] = useState<JournalDraft>(blank);
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [feedback, setFeedback] = useState("");
  const list = entries(snapshot);
  const setField = (name: keyof JournalDraft, value: string) => setDraft({ ...draft, [name]: value });
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.market.trim() || (draft.r.trim() && !Number.isFinite(Number(draft.r)))) {
      setFeedback("Enter a market and a numeric R value, or leave R blank.");
      return;
    }
    try {
      const current = entries(localStorage.getItem(journalKey) ?? "");
      const row = { ...draft, market: draft.market.trim(), id: editing?.id ?? crypto.randomUUID(), loggedAt: editing?.loggedAt ?? Date.now() };
      const updated = editing ? current.map((item) => item.id === row.id ? row : item) : [row, ...current];
      localStorage.setItem(journalKey, JSON.stringify(updated));
      window.dispatchEvent(new Event(changeEvent));
      setDraft(blank);
      setEditing(null);
      setFeedback("Saved in this browser.");
    } catch {
      setFeedback("This browser could not save the journal entry.");
    }
  }
  return <section className="evidence-panel" aria-labelledby="trade-journal-heading">
    <h3 id="trade-journal-heading">Manual trade journal</h3>
    <p className="ai-sub">Manual entries stay in this browser’s local storage. Engine and live-paper statistics use their own records.</p>
    <form onSubmit={save}>
      <div className="phase12-inputs">
        <label>Market<input required value={draft.market} onChange={(event) => setField("market", event.target.value)} maxLength={40} /></label>
        <label>Outcome<select value={draft.outcome} onChange={(event) => setField("outcome", event.target.value)}>
          {outcomes.map((outcome) => <option key={outcome}>{outcome}</option>)}
        </select></label>
        <label>Realized R<input inputMode="decimal" value={draft.r} onChange={(event) => setField("r", event.target.value)} maxLength={20} /></label>
        <label>Tags<input value={draft.tags} onChange={(event) => setField("tags", event.target.value)} maxLength={200} /></label>
        <label className="phase12-notes">Notes<textarea value={draft.notes} onChange={(event) => setField("notes", event.target.value)} maxLength={2000} /></label>
      </div>
      <button className="button mini-btn" type="submit">{editing ? "Update journal entry" : "Save journal entry"}</button>
      {editing && <button className="button mini-btn" type="button" onClick={() => { setDraft(blank); setEditing(null); }}>Cancel edit</button>}
    </form>
    {feedback && <p role="status">{feedback}</p>}
    {list.length ? <ul className="phase12-journal">{list.map((row) => <li key={row.id}>
      <strong>{row.market}</strong> · {row.outcome} · {row.r.trim() ? rLabel(Number(row.r)) : "R unrecorded"} · {timeLabel(row.loggedAt)}
      {row.tags && <p>Tags {row.tags}</p>}{row.notes && <p>{row.notes}</p>}
      <button className="button mini-btn" type="button" onClick={() => { setEditing(row); setDraft(row); setFeedback(""); }}>Edit entry</button>
    </li>)}</ul> : <p>No manual entries yet.</p>}
  </section>;
}
