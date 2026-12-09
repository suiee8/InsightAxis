import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
import { CollectionHub } from "@/components/collection/CollectionHub";
import { FacetIcon } from "@/components/facet/FacetIcon";
import { SavedSpecimens } from "@/components/facet/SpecimenCatalogue";

export const metadata = pageMetadata("Collection", "Find bookmarked specimens, saved paper plans, replay outcomes, and simulated backtests.");

export default function CollectionPage() {
  return (
    <div className="facet-wrap">
      <section className="facet-page-intro">
        <div className="facet-kicker"><FacetIcon name="bookmark" />Saved specimens</div>
        <h1 id="page-title" className="facet-page-title" data-build="title"><span data-sample>Your</span>{" "}<em data-sample>collection</em></h1>
        <p>Your saved forms stay in this browser. <Link className="facet-inline-link" href="#market-research">Open saved market research</Link></p>
      </section>
      <SavedSpecimens />
      <CollectionHub />
    </div>
  );
}
