import type { Metadata } from "next";
import { ArchiveInventory } from "./ArchiveInventory";

export const metadata: Metadata = { title: "Data health" };

export default function DataHealthPage() {
  return (
    <main className="wrap">
      <section className="page-intro">
        <h1 className="page-title">Data health</h1>
        <p>Imported Binance candle coverage and archive verification.</p>
      </section>
      <ArchiveInventory />
      <section className="evidence-panel">
        <h2>Known limits</h2>
        <ul>
          <li>Four BTCUSDT and ETHUSDT spot hourly partitions from December 2021 and March 2023 were excluded by Phase 10 Amendment A1. Bounded replay uses the independently imported 4h and 1d candles.</li>
          <li>The Phase 10 import records 61 missing ETHUSDT USD-M metrics partitions. The registered strategies use none of those metrics.</li>
          <li>Aggregate-trade volume reconciliation is outstanding. The imported pair universe is subject to survivorship bias.</li>
        </ul>
      </section>
    </main>
  );
}
