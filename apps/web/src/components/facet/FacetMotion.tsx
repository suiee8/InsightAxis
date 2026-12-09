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
    let frame = 0;

    const start = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          void import("./space.js").then(({ createFacetSpace }) => {
            if (!disposed) dispose = createFacetSpace({
              ...canvases,
              main,
              motionEnabled: () => !motionDisabled(),
              subscribeMotion,
            });
          });
        });
      });
    };

    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });

    return () => {
      disposed = true;
      window.removeEventListener("load", start);
      if (frame) cancelAnimationFrame(frame);
      dispose?.();
    };
  }, []);

  return <>
    <canvas className="facet-stars" aria-hidden="true" ref={stars} />
    <canvas className="facet-formation" aria-hidden="true" ref={ink} />
  </>;
}
