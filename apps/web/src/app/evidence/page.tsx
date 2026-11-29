import type { Metadata } from "next";
import { EvidenceStatus } from "@/components/evidence/EvidenceStatus";
import { PublishedBenchmarks } from "@/components/evidence/PublishedBenchmarks";
import { Phase12Evidence } from "@/components/phase12/Phase12Evidence";

export const metadata: Metadata = { title: "Evidence" };

export default function EvidencePage() {
  return (
    <div className="wrap">
      <header className="page-intro">
        <h1 className="page-title">Trading <em>evidence</em></h1>
        <p>Review published results, market-specific replay and paper observations, and the archive coverage behind them.</p>
        <nav className="evidence-jump" aria-label="Evidence sections">
          <a className="button mini-btn" href="#validation">Validation status</a>
          <a className="button mini-btn" href="#market-evidence">Market evidence</a>
          <a className="button mini-btn" href="#benchmarks">Published benchmarks</a>
          <a className="button mini-btn" href="#archive">Archive coverage</a>
        </nav>
      </header>
      <Phase12Evidence />
      <EvidenceStatus />
      <PublishedBenchmarks />
    </div>
  );
}
