import Link from "next/link";
import { Icon } from "@/components/icons";
import { ASSET_CLASSES } from "@/lib/catalogue";

export function AtlasCatalogue() {
  return (
    <section className="catalogue specimen-grid" aria-label="Asset classes">
      {ASSET_CLASSES.map((asset) => (
        <article className="card" data-build="card" key={asset.slug}>
          <Link href={`/atlas/${asset.slug}`} className="atlas-market">
            <div className="card-info">
              <h3>{asset.name}</h3>
              <p>{asset.kind}</p>
            </div>
            <Icon name="ray" />
          </Link>
        </article>
      ))}
    </section>
  );
}
