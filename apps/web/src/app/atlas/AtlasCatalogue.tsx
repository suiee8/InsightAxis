import Link from "next/link";
import { Icon } from "@/components/icons";
import { ACTIVE_MARKETS, marketTypeLabel } from "@/lib/markets";

export function AtlasCatalogue() {
  return (
    <section className="catalogue specimen-grid" aria-label="Markets">
      {ACTIVE_MARKETS.map((asset) => (
        <article className="card" data-build="card" key={asset.id}>
          <Link href={`/atlas/${asset.id}`} className="atlas-market">
            <div className="card-info">
              <h2>{asset.name}</h2>
              <p>{marketTypeLabel(asset)}</p>
            </div>
            <Icon name="ray" />
          </Link>
        </article>
      ))}
    </section>
  );
}
