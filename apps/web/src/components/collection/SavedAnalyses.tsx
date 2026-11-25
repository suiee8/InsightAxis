"use client";

import { edgeStatus, PAPER_ONLY, type EdgeStatus } from "@/components/EdgeStatus";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Verdict } from "@insightaxis/agent";
import { Icon } from "../icons";

type SavedVerdict = Verdict & { edgeStatus?: EdgeStatus };

const BIAS: Record<Verdict["bias"], string> = { long: "Long", short: "Short", neutral: "Neutral", no_trade: "No trade" };

/** Verdicts saved by Analyze, newest first. They are stored on this machine, in the API's database. */
export function SavedAnalyses() {
  const [rows, setRows] = useState<SavedVerdict[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    fetch("/api/ai/verdicts?limit=30")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: { verdicts: SavedVerdict[] }) => {
        if (!stop) setRows(j.verdicts);
      })
      .catch((e: unknown) => {
        if (!stop) setError(e instanceof Error ? e.message : "Could not load.");
      });
    return () => {
      stop = true;
    };
  }, []);
  if (error) return <p className="vd-error">Could not load saved analyses ({error}).</p>;
  if (rows === null) return <p className="ai-sub loading-block">Loading…</p>;
  if (rows.length === 0)
    return (
      <div className="empty" data-build="panel">
        <Icon name="bookmark" />
        <h3>No saved analyses</h3>
        <p>Every time you press Analyze on the dashboard, the verdict is saved here with the provider and model that wrote it.</p>
        <Link className="button primary" href="/">
          <Icon name="grid" />
          Open dashboard
        </Link>
      </div>
    );
  return (
    <div className="ai-table-wrap" tabIndex={0} role="region" aria-label="Saved analyses">
      <table className="ai-table">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Market</th>
            <th scope="col">Verdict</th>
            <th scope="col">Edge status</th>
            <th scope="col">Written by</th>
            <th scope="col">Packet hash</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.id}>
              <td>{new Date(v.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</td>
              <th scope="row">
                {v.symbol} · {v.venue} · {v.timeframe}
              </th>
              <td>
                {BIAS[v.bias]}, {v.confidence} confidence
              </td>
              <td>{edgeStatus(v.edgeStatus) === "Unvalidated" ? PAPER_ONLY : edgeStatus(v.edgeStatus)}</td>
              <td>{v.source === "model" && v.provider ? `${v.provider.label} · ${v.provider.model}` : "Engine only"}</td>
              <td className="vd-hash">{v.packetHash.slice(0, 12)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
