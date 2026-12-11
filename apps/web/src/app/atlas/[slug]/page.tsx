import { PageTitle } from "@/components/PageTitle";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MarketQuotes } from "@/components/MarketQuotes";
import { ACTIVE_MARKETS, marketTypeLabel } from "@/lib/markets";
import { pageMetadata } from "@/lib/site-metadata";

export function generateStaticParams() {
  return ACTIVE_MARKETS.map(market => ({ slug: market.id }));
}

export const unstable_paramMatching = { slug: "not-found" };

export async function generateMetadata({ params }: PageProps<"/atlas/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const market = ACTIVE_MARKETS.find(item => item.id === slug);
  if (!market) notFound();
  return pageMetadata(market.name, `Binance ${marketTypeLabel(market)} quotes for ${market.name}.`);
}

export default function MarketPage({ params }: PageProps<"/atlas/[slug]">) {
  return (
    <Suspense fallback={
      <div className="facet-wrap market-detail">
        <header className="page-intro">
          <Link className="market-chart-link" href="/atlas">← All markets</Link>
          <PageTitle primary="Market" accent="quotes" />
          <p role="status">Loading market details…</p>
        </header>
      </div>
    }>
      <MarketDetail params={params} />
    </Suspense>
  );
}

async function MarketDetail({ params }: Pick<PageProps<"/atlas/[slug]">, "params">) {
  const { slug } = await params;
  const market = ACTIVE_MARKETS.find(item => item.id === slug);
  if (!market) notFound();

  return (
    <div className="facet-wrap market-detail">
      <header className="page-intro">
        <Link className="market-chart-link" href="/atlas">← All markets</Link>
        <PageTitle primary={market.name} accent="market" />
        <p>{market.symbol} · Binance {marketTypeLabel(market)}</p>
        {market.marketType === "perp" && <p>This perpetual contract has exchange funding and tracks the metal through a derivative.</p>}
      </header>
      <MarketQuotes marketId={market.id} />
    </div>
  );
}
