"use client";

import { PUBLIC_LIVE } from "@/lib/config";
import { useEffect, useRef, useState } from "react";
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
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);
  const plan = result?.plan;
  const stopDistance = plan ? Math.abs(plan.entry - plan.stop) : 0;
  const spot = result && activeMarket("binance", result.symbol)?.marketType === "spot";
  const share = spot && plan && stopDistance > 0 ? (plan.entry + plan.stop) * costRate / stopDistance : null;

  const fields = useRef<HTMLFieldSetElement>(null);
  function clearRead() {
    setResult(null);
    setNote("");
    setMessage("");
  }

  async function analyze() {
    if (request.current || !fields.current) return;
    // This action sends only the explicit JSON request. No native form submission.
    const controls = fields.current.elements;
    const market = controls.namedItem("planner-market");
    const timeframe = controls.namedItem("planner-timeframe");
    if (!(market instanceof HTMLSelectElement) || !(timeframe instanceof HTMLSelectElement)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    clearRead();
    setMessage("Reading the selected market…");
    try {
      const response = PUBLIC_LIVE
        ? await fetch("/api/v1/market-read?" + new URLSearchParams({venue:"binance",symbol:market.value,timeframe:timeframe.value}), {signal:controller.signal})
        : await fetch("/api/analyze", { method: "POST", headers: { "content-type": "application/json" },
        signal: controller.signal, body: JSON.stringify({ venue: "binance", symbol: market.value, timeframe: timeframe.value }) });
      const body = await response.json();
      if (!response.ok) {
        setMessage(typeof body.detail === "string" ? body.detail : "Analysis is temporarily unavailable.");
        return;
      }
      if (body?.symbol !== market.value || body.timeframe !== timeframe.value) {
        setMessage("The analysis does not match this market and timeframe. Try again.");
        return;
      }
      setResult(body);
      setMessage("");
    } catch {
      if (!controller.signal.aborted) setMessage("Could not read this market. Check the data feed and try again.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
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
    <fieldset ref={fields} className="evidence-panel planner-fields" aria-label="Analyze a market" onChange={clearRead}>
      <legend>Analyze a market</legend>
      <div className="planner-field">
        <label htmlFor="planner-market">Market</label>
        <select id="planner-market" disabled={busy}>
          {ACTIVE_MARKETS.map(market => <option key={market.id} value={market.symbol}>{market.name} · {marketTypeLabel(market)}</option>)}
        </select>
      </div>
      <div className="planner-field">
        <label htmlFor="planner-timeframe">Timeframe</label>
        <select id="planner-timeframe" defaultValue="4h" disabled={busy}>
          {intervals.map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      <button type="button" onClick={analyze} className="button primary" disabled={busy}>{busy ? "Analyzing…" : "Analyze"}</button>
    </fieldset>
    <p role="status">{message}</p>
    {result && <section className="evidence-panel" aria-label="Descriptive engine read">
      <h2>{result.symbol} · {result.timeframe}</h2><p>{result.biasLabel} · {result.confidence} confidence</p>
      <p>{result.summary}</p>
      {plan ? <>
        <p>Entry {plan.entry} · Stop {plan.stop}</p><p>Estimated stop-side round-trip cost {share === null ? "—" : `${share.toFixed(3)} R`}.</p>
        <p>{spot ? "Fee 10 bp and adverse slippage 2 bp per side." : "USDT perpetual. Funding and execution costs are unavailable in this planner."}</p>
        {spot && <PositionRisk verdictId={result.id} money={(value) => value.toLocaleString(undefined, { maximumFractionDigits: 2 })} />}
        <label className="planner-note">Journal note <textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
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
