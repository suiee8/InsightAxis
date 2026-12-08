"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useCallback, useState } from "react";

const BullCanvas = dynamic(() => import("./BullCanvas"), { ssr: false });

export function BullStage() {
  const [view, setView] = useState<"poster" | "loading" | "ready" | "failed">("poster");
  const active = view === "ready" || view === "loading";
  const reportReady = useCallback((ready: boolean) => setView(ready ? "ready" : "failed"), []);
  return (
    <figure className="bull-stage" data-model-ready={view === "ready"}>
      <div className="bull-viewport">
        <Image src="/atlas-bull.webp" alt="Graphite Charging Bull sculpture with a lowered head and sweeping horns" width={640} height={580} preload unoptimized />
        {active && <BullCanvas onReady={reportReady} />}
      </div>
      <figcaption>
        <button type="button" className="bull-view" aria-pressed={active}
          onClick={() => setView(active ? "poster" : "loading")}>
          {active ? "Close 3D" : view === "failed" ? "Retry 3D" : "Explore in 3D"}
        </button>
        <span role="status">{view === "loading" ? "Loading sculpture…" : view === "failed" ? "3D unavailable" : ""}</span>
      </figcaption>
    </figure>
  );
}
