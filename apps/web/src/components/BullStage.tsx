"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const BullCanvas = dynamic(() => import("./BullCanvas"), { ssr: false });

export function BullStage() {
  const stage = useRef<HTMLElement>(null);
  const [startModel, setStartModel] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    let frame = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      // Give the page and its poster a frame before loading the interactive scene.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setStartModel(true));
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <figure ref={stage} className="bull-stage" data-model-ready={ready}>
      <Image src="/atlas-bull.webp" alt="Graphite charging bull sculpture" width={640} height={580} loading="eager" unoptimized />
      {startModel && <BullCanvas onReady={setReady} />}
    </figure>
  );
}
