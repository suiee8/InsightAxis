"use client";

import { useEffect, useRef } from "react";
import { motionDisabled, subscribeMotion } from "@/lib/motion";

export function FacetMotion() {
  const stars = useRef<HTMLCanvasElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const main = document.getElementById("main");
    if (!main || !stars.current || !ink.current) return;
    const canvases = { stars: stars.current, ink: ink.current };
    let disposed = false;
    let dispose: (() => void) | undefined;

    void import("./space.js").then(({ createFacetSpace }) => {
      if (!disposed) dispose = createFacetSpace({
        ...canvases,
        main,
        motionEnabled: () => !motionDisabled(),
        subscribeMotion,
      });
    });

    return () => {
      disposed = true;
      dispose?.();
    };
  }, []);

  return <>
    <canvas className="facet-stars" aria-hidden="true" ref={stars} />
    <canvas className="facet-formation" aria-hidden="true" ref={ink} />
  </>;
}
