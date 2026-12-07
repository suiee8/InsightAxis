"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useState } from "react";

const BullCanvas = dynamic(() => import("./BullCanvas"), { ssr: false });

export function BullStage() {
  const [ready, setReady] = useState(false);
  return (
    <figure className="bull-stage" data-model-ready={ready}>
      <div className="bull-viewport">
        <Image src="/atlas-bull.webp" alt="Graphite Charging Bull sculpture with a lowered head and sweeping horns" width={640} height={580} preload unoptimized />
        <BullCanvas onReady={setReady} />
      </div>

    </figure>
  );
}
