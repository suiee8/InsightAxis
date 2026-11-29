import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CollectionHub } from "@/components/collection/CollectionHub";
import type { Scope } from "@/lib/phase12";
import { readCollectionIndex, readPhase12, tradePage, validScope } from "@/server/phase12";

export const metadata: Metadata = {
  title: "Collection · Tactical Dossiers, Ledger & Layouts",
  description: "Saved analyses, forward verdict ledger, performance calibration, and multi-chart workspace presets.",
};

async function SavedCollection() {
  await connection();
  const index = await readCollectionIndex();
  const defaultMarket = index?.replays.some((run) => run.symbol === "BTC/USDT")
    ? "BTC/USDT"
    : index?.replays.flatMap((run) => run.symbol ? [run.symbol] : []).sort()[0];
  const receipt = index?.replays.find((run) => run.symbol === defaultMarket && run.timeframe === "4h");
  const scope = receipt && validScope(receipt.id) ? await readPhase12<Scope>(`stats/${receipt.id}.json`) : null;
  return <CollectionHub initial={{ index, batch: null, freshness: null }} firstScope={scope && tradePage(scope, new URLSearchParams())} />;
}

export default function CollectionPage() {
  return <Suspense fallback={<p className="wrap" role="status">Loading precomputed collection statistics…</p>}><SavedCollection /></Suspense>;
}
