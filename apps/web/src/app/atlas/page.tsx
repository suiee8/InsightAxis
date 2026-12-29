import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { MarketQuotes } from "@/components/MarketQuotes";
import { IntentLink } from "@/components/IntentLink";

export const metadata = pageMetadata("Markets", "Compare Binance quotes for Bitcoin, Ethereum, gold, and silver.");

export default function AtlasPage() {
  return (
    <div className="facet-wrap">
      <header className="page-intro">
        <PageTitle primary="Market" accent="quotes" />
        <p>Compare Binance spot and perpetual contracts. Each market links to its own quote and trading view.</p>
        <IntentLink className="button" href="/trading/grid">Four charts</IntentLink>
      </header>
      <section aria-label="Binance markets">
        <MarketQuotes />
      </section>
    </div>
  );
}
