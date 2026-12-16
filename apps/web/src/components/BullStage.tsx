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
    if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Touch screens keep the poster until the visitor interacts with the sculpture.
    if (matchMedia("(pointer: coarse), (max-width: 760px)").matches) {
      const activate = () => setStartModel(true);
      element.addEventListener("pointerdown", activate, { once: true });
      return () => element.removeEventListener("pointerdown", activate);
    }
    let frame = 0;
    let fallback = 0;
    let paint: PerformanceObserver | undefined;

    function startAfterFrame() {
      if (frame) return;
      paint?.disconnect();
      window.clearTimeout(fallback);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setStartModel(true));
      });
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      // Keep the WebGL startup off the first paint of a cold dashboard visit.
      if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("paint") ||
          performance.getEntriesByName("first-contentful-paint", "paint").length) {
        startAfterFrame();
        return;
      }
      paint = new PerformanceObserver(list => {
        if (list.getEntriesByName("first-contentful-paint").length) startAfterFrame();
      });
      paint.observe({ type: "paint", buffered: true });
      fallback = window.setTimeout(startAfterFrame, 1200);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      paint?.disconnect();
      window.clearTimeout(fallback);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <figure ref={stage} className="bull-stage" data-model-ready={ready}>
      <Image src="/atlas-bull.webp" alt="Graphite charging bull sculpture" width={640} height={580} loading="eager" fetchPriority="high" unoptimized />
      {startModel && <BullCanvas onReady={setReady} />}
    </figure>
  );
}
