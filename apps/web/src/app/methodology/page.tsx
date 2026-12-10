import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("Methodology", "Understand sources, model limits and the published evidence.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="Engine" accent="methodology" /></header>
    <h2>Data and timing</h2><p>Charts show Binance spot for BTC and ETH and Binance USDT perpetual contracts for gold and silver. Replay uses completed bars and the receipt-backed historical data identified on each saved result. Missing data is identified rather than filled.</p>
    <h2>Engine and results</h2><p>The engine combines price structure, indicators and Elliott Wave scenarios. The evidence agreement score is separate from the probability of a profitable trade. A scenario or a confidence score is not a forecast guarantee.</p>
    <p>R is the initial entry-to-stop risk. Replay describes archived outcomes. Paper outcomes reflect prospective simulations and use separate populations. Each saved view identifies its cost assumptions, period and sample requirements. Pooled and exploratory rankings are research summaries.</p>
    <h2>Limits</h2><p>No configuration shows a validated edge. Validation criteria and bindings are retained with the research records. Missing uncertainty intervals and incomplete receipts are identified on the evidence page.</p>
    <Link href="/evidence">Review the evidence</Link>
  </div>;
}
