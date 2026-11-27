import type { Metadata } from "next";
import { CollectionHub } from "@/components/collection/CollectionHub";

export const metadata: Metadata = {
  title: "Collection · Tactical Dossiers, Ledger & Layouts",
  description: "Saved analyses, forward verdict ledger, performance calibration, and multi-chart workspace presets.",
};

export default function CollectionPage() {
  return <CollectionHub />;
}
