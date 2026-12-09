import type { Metadata } from "next";
import { pageMetadata } from "@/lib/site-metadata";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icons";
import { Heatmap } from "@/components/Heatmap";
import { ACTIVE_MARKETS, marketTypeLabel } from "@/lib/markets";

export function generateStaticParams() {
  return ACTIVE_MARKETS.map((a) => ({ slug: a.id }));
}

export async function generateMetadata({ params }: PageProps<"/atlas/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const a = ACTIVE_MARKETS.find((x) => x.id === slug);
  return a ? pageMetadata(`${a.name} · Atlas`, `Market overview for ${a.name} on Binance ${marketTypeLabel(a)}.`) : pageMetadata("Market atlas","InsightAxis market catalogue.");
}

export default async function AssetClassPage({ params }: PageProps<"/atlas/[slug]">) {
  const { slug } = await params;
  const a = ACTIVE_MARKETS.find((x) => x.id === slug);
  if (!a) notFound();
  return (
    <div className="wrap">
      <section className="inspector">
        <Link className="back" href="/atlas">
          <Icon name="back" />
          Back to atlas
        </Link>
        <div className="inspector-layout atlas-detail">
          <div className="specimen-copy">
            <div className="kicker">
              {marketTypeLabel(a)}
            </div>
            <h1 id="page-title" className="specimen-title" data-build="title">
              <span data-sample>{a.name}</span>
            </h1>
            <p className="body-copy">{a.symbol} · {marketTypeLabel(a)}</p>
          </div>
          <dl className="facts" data-build="panel">
            <div>
              <dt>Providers</dt>
              <dd>Binance</dd>
            </div>
          </dl>
        </div>
      </section>
      <section className="section" aria-labelledby="atlas-markets">
        <div className="section-heading">
          <h2 id="atlas-markets">Market quotes</h2>
        </div>
        <Heatmap marketId={a.id} />
      </section>
    </div>
  );
}
