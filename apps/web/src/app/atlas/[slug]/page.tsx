import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icons";
import { Heatmap, type MarketClass } from "@/components/Heatmap";
import { ASSET_CLASSES } from "@/lib/catalogue";

const marketClasses: Record<(typeof ASSET_CLASSES)[number]["slug"], MarketClass> = {
  crypto: "crypto", equities: "equity", forex: "forex", commodities: "commodity", indices: "etf", derivatives: "derivatives",
};

export function generateStaticParams() {
  return ASSET_CLASSES.map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: PageProps<"/atlas/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const a = ASSET_CLASSES.find((x) => x.slug === slug);
  return { title: a ? `${a.name} · Atlas` : "Atlas" };
}

export default async function AssetClassPage({ params }: PageProps<"/atlas/[slug]">) {
  const { slug } = await params;
  const a = ASSET_CLASSES.find((x) => x.slug === slug);
  if (!a) notFound();
  return (
    <div className="wrap">
      <section className="inspector">
        <Link className="back" href="/atlas">
          <Icon name="atlas" />
          Back to atlas
        </Link>
        <div className="inspector-layout atlas-detail">
          <div className="specimen-copy">
            <div className="kicker">
              <Icon name="cube" />
              {a.kind}
            </div>
            <h1 id="page-title" className="specimen-title" data-build="title">
              <span data-sample>{a.name}</span>
            </h1>
            <p className="body-copy">{a.description}</p>
          </div>
          <dl className="facts" data-build="panel">
            <div>
              <dt>Providers</dt>
              <dd>{a.providers}</dd>
            </div>
          </dl>
        </div>
      </section>
      <section className="section" aria-labelledby="atlas-markets">
        <div className="section-heading">
          <h2 id="atlas-markets">Market quotes</h2>
        </div>
        <Heatmap marketClass={marketClasses[a.slug]} />
      </section>
    </div>
  );
}
