import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("Risk disclaimer", "Trading involves risk. InsightAxis charts and simulations are for research and paper trading.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="Risk" accent="disclaimer" /></header>
    <p>InsightAxis provides research and decision support. It does not give financial advice, guarantee results, or place trades. No configuration shows a validated edge.</p>
    <p>Markets can move sharply. Fees, slippage, funding, outages and liquidity can materially change results. Derivatives can magnify losses. A chart, backtest or paper result does not establish what you could achieve with real money.</p>
    <p>Check data, contract terms, position size and downside independently. Only use risk you can afford to lose.</p>
    <Link href="/evidence">Review the evidence</Link>
  </div>;
}
