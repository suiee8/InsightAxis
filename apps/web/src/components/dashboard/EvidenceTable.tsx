"use client";

import { useEffect, useState } from "react";

type Row = {
  tf: string; status: string; reason: string; bars?: number; pairs?: number;
  fills?: number[]; metrics?: Record<string, string>; through?: string;
  forwardStart?: number; reviewAt?: number; recorded?: number; settled?: number; missed?: number;
};

export function EvidenceTable({ symbol, timeframe }: { symbol: string; timeframe: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    const ctrl = new AbortController();
    async function refresh() {
      try {
        const res = await fetch("/api/v1/learning/quant/evidence?" + new URLSearchParams({ symbol }),
          { signal: ctrl.signal, cache: "no-store" });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!ctrl.signal.aborted) setRows(data.symbol === symbol ? data.rows : []);
      } catch { if (!ctrl.signal.aborted) setRows([]); }
    }
    void refresh();
    const timer = setInterval(refresh, 60000);
    return () => { clearInterval(timer); ctrl.abort(); };
  }, [symbol]);
  const current = rows.find(r => r.tf === timeframe);
  return <details className="vd-note research-table">
    <summary>{timeframe} research · {current?.status ?? "Data unavailable"}</summary>
    <p>{current?.reason ?? "Waiting for verified evidence."}</p>
    {current?.through && <p>Development through {current.through} UTC · {current.bars} continuous bars</p>}
    {current?.forwardStart && current.reviewAt && <p>Forward window · {new Date(current.forwardStart).toISOString().slice(0,10)} to {new Date(current.reviewAt).toISOString().slice(0,10)} UTC</p>}
    {current?.recorded != null && <p>Forward · {current.recorded} recorded · {current.settled} settled · {current.missed} missed</p>}
    <div style={{overflowX:"auto"}}>
      <table aria-label="Timeframe evidence">
        <thead><tr>{["Interval","Pairs","Fills¹","Evidence","Win % (95%)","Net R","Profit factor","Drawdown","Funding R","Costs R","Stress R","Paired 95%"].map(k=><th key={k}>{k}</th>)}</tr></thead>
        <tbody>{rows.map(r=><tr key={r.tf} aria-current={r.tf === timeframe}>
          <th>{r.tf}</th><td>{r.pairs ?? "—"}</td><td>{r.fills?.join(" / ") ?? "—"}</td><td>{r.status}</td>
          {["win","net","factor","drawdown","funding","cost","stress","paired"].map(k=><td key={k}>{r.metrics?.[k] ?? "—"}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p>¹ Reference / volatility stop. Development pairs include abstentions. Performance columns show the volatility stop after forward review. R averages use fills, paired bounds include abstentions. A dash means insufficient verified evidence. Research only.</p>
  </details>;
}
