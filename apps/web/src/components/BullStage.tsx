"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useState } from "react";

const BullCanvas = dynamic(() => import("./BullCanvas"), { ssr: false });

export function BullStage() {
  const [ready, setReady] = useState(false);
  return (
    <figure className="bull-stage" data-model-ready={ready}>
      <Image src="/atlas-bull.webp" alt="Graphite charging bull sculpture" width={640} height={580} loading="eager" unoptimized />
      <BullCanvas onReady={setReady} />
    </figure>
  );
}
