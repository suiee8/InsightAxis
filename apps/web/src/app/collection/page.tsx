import { pageMetadata } from "@/lib/site-metadata";
import { CollectionHub } from "@/components/collection/CollectionHub";

export const metadata = pageMetadata("Collection", "Find saved analyses, paper plans, replay outcomes, and simulated backtests.");

export default function CollectionPage() {
  return <div className="facet-wrap"><CollectionHub /></div>;
}
