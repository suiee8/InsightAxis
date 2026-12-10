import { pageMetadata } from "@/lib/site-metadata";
import { MarketQuotes } from "@/components/MarketQuotes";

export const metadata = pageMetadata("Markets", "Compare Binance quotes for Bitcoin, Ethereum, gold, and silver.");

export default function AtlasPage() {
  return (
    <div className="facet-wrap">
      <header className="page-intro">
        <h1 className="page-title">Markets</h1>
        <p>Compare Binance spot and perpetual contracts. Each market links to its own quote and trading view.</p>
      </header>
      <section aria-label="Binance markets">
        <MarketQuotes />
      </section>
    </div>
  );
}
