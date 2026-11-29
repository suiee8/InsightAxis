import type { Metadata } from "next";
import { EvidenceStatsPanel } from "@/components/evidence/EvidenceStatsPanel";

export const metadata: Metadata = { title: "Evidence" };

const phase10 = "https://example.invalid/original-repository/blob/b430d76/docs";

export default function EvidencePage() {
  return (
    <main className="wrap">
      <section className="page-intro">
        <h1 className="page-title">Trading evidence</h1>
        <p>All 21 registered configurations remain Unvalidated. The final holdout is sealed.</p>
      </section>
      <EvidenceStatsPanel title="Replayed and forward evidence" />
      <section className="evidence-panel">
        <h2>Registered benchmarks and strategies</h2>
        <p>The approved Phase 10 A1 comparison found no strategy with demonstrated after-cost outperformance over both B0 and B1. There is no nomination.</p>
        <p>Phase 11 replay uses a bounded pre-holdout window and reports risk in R. The registered benchmarks use their original train and validation windows and portfolio-return metrics.</p>
        <ul>
          <li><a href={phase10 + "/phases/phase-10-recovery.md#phase-10-a1-rerun"}>A1 results for all 21 configurations and benchmarks B0–B3</a></li>
          <li><a href={phase10 + "/EVIDENCE-PROTOCOL.md"}>Registered protocol and trust criteria</a></li>
        </ul>
      </section>
    </main>
  );
}
