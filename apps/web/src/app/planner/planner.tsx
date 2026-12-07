"use client";

import { useState } from "react";
import type { Verdict } from "@insightaxis/agent";
import { PositionRisk } from "@/components/dashboard/PositionRisk";

import { ACTIVE_MARKETS, activeMarket, marketTypeLabel } from "@/lib/markets";

const intervals = ["1h", "4h", "1d"];
const paperKey = "ia.planner.paper.v1";
const costRate = 0.0012;
type Entry = { id: string; symbol: string; timeframe: string; entry: number; stop: number; note: string };

export function Planner() {
  const [result, setResult] = useState<Verdict | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [journal, setJournal] = useState<Entry[] | null>(null);
  const plan = result?.plan;
  const stopDistance = plan ? Math.abs(plan.entry - plan.stop) : 0;
  const spot = result && activeMarket("binance", result.symbol)?.marketType === "spot";
  const share = spot && plan && stopDistance > 0 ? (plan.entry + plan.stop) * costRate / stopDistance : null;

  async function analyze(form: FormData) {
    setBusy(true);
    setResult(null);
    setMessage("Reading the selected market…");
    try {
      const response = await fetch("/api/analyze", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ venue: "binance", symbol: form.get("market"), timeframe: form.get("timeframe") }) });
      if (!response.ok) throw new Error();
      setResult(await response.json());
      setMessage("");
    } catch {
      setMessage("Could not read this market. Check the data feed and try again.");
    } finally {
      setBusy(false);
    }
  }

  function currentJournal(): Entry[] {
    const saved: unknown = JSON.parse(localStorage.getItem(paperKey) ?? "[]");
    return Array.isArray(saved) ? (saved as Entry[]).filter((entry) => activeMarket("binance", entry?.symbol)) : [];
  }

  function save() {
    if (!plan || !result) return;
    try {
      const entry: Entry = { id: result.id, symbol: result.symbol, timeframe: result.timeframe,
        entry: plan.entry, stop: plan.stop, note: note.trim() };
      const entries = [entry, ...currentJournal().filter((row) => row.id !== entry.id)].slice(0, 100);
      localStorage.setItem(paperKey, JSON.stringify(entries));
      setJournal(entries);
      setMessage("Simulated plan saved in this browser.");
    } catch {
      setMessage("Browser storage is unavailable.");
    }
  }

  return <>
    <form className="evidence-panel" action={analyze}>
      <label>Market <select name="market">{ACTIVE_MARKETS.map((market) => <option key={market.id} value={market.symbol}>{market.name} · {marketTypeLabel(market)}</option>)}</select></label>{" "}
      <label>Timeframe <select name="timeframe" defaultValue="4h">{intervals.map((value) => <option key={value}>{value}</option>)}</select></label>{" "}
      <button type="submit" className="button primary" disabled={busy}>Analyze</button>
    </form>
    <p role="status">{message}</p>
    {result && <section className="evidence-panel" aria-label="Descriptive engine read">
      <h2>{result.symbol} · {result.timeframe}</h2><p>{result.biasLabel} · {result.confidence} confidence</p>
      {plan ? <>
        <p>Entry {plan.entry} · Stop {plan.stop}</p><p>Estimated stop-side round-trip cost {share === null ? "—" : `${share.toFixed(3)} R`}.</p>
        <p>{spot ? "Fee 10 bp and adverse slippage 2 bp per side." : "USDT perpetual. Funding and execution costs are unavailable in this planner."}</p>
        {spot && <PositionRisk verdictId={result.id} money={(value) => value.toLocaleString(undefined, { maximumFractionDigits: 2 })} />}
        <label>Journal note <textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <button className="button" type="button" onClick={save}>Save simulated plan and note</button>
      </> : <p>No trade plan is available for this read.</p>}
    </section>}
    <section className="evidence-panel" aria-label="Browser paper journal"><h2>Paper journal</h2>
      {journal === null ? <button type="button" className="button" onClick={() => {
        try { setJournal(currentJournal()); } catch { setMessage("Browser storage is unavailable."); }
      }}>Open journal</button> : journal.length ? <ul>{journal.map((item) => <li key={item.id}>{item.symbol} · {item.timeframe} · {item.entry} / {item.stop}<p>{item.note}</p></li>)}</ul>
        : <p>No saved plans.</p>}
      <p>Journal entries stay in this browser. Saving a plan does not enroll a strategy or submit an order.</p>
    </section>
  </>;
}
