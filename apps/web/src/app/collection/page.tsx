import { pageMetadata } from "@/lib/site-metadata";
import { CollectionHub } from "@/components/collection/CollectionHub";

export const metadata = pageMetadata("Collection","Review saved paper plans, replay outcomes, and simulated backtests.");

export default function CollectionPage() {
  return <CollectionHub />;
}
