"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { motionDisabled, subscribeMotion } from "@/lib/motion";

const depths = [.32, .65, 1];

export function StarfieldMotion({ children }: { children: ReactNode }) {
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = field.current;
    if (!root) return;
    const layers = root.querySelectorAll<HTMLElement>(".starfield-layer");
    const listeners = new AbortController();
    const passive = { signal: listeners.signal, passive: true };
    let frame = 0, pointerX = 0, pointerY = 0;
    let animated = !motionDisabled();

    function moveLayers() {
      frame = 0;
      const x = animated ? -pointerX * 12 : 0;
      const y = animated ? -pointerY * 8 - Math.min(14, Math.max(0, window.scrollY) * .02) : 0;
      layers.forEach((layer, index) => {
        const depth = depths[index]!;
        layer.style.transform = `translate3d(${x * depth}px, ${y * depth}px, 0)`;
      });
    }

    function queueMove() {
      if (!frame && animated && !document.hidden) frame = requestAnimationFrame(moveLayers);
    }

    window.addEventListener("pointermove", event => {
      if (!animated || event.pointerType === "touch") return;
      pointerX = 2 * event.clientX / window.innerWidth - 1;
      pointerY = 2 * event.clientY / window.innerHeight - 1;
      queueMove();
    }, passive);
    document.documentElement.addEventListener("pointerleave", () => {
      pointerX = pointerY = 0;
      queueMove();
    }, passive);
    window.addEventListener("scroll", queueMove, passive);
    const syncVisibility = () => {
      root.dataset.paused = String(document.hidden);
      if (!document.hidden) queueMove();
    };
    document.addEventListener("visibilitychange", syncVisibility, passive);
    const syncMotion = () => {
      animated = !motionDisabled();
      if (!animated) pointerX = pointerY = 0;
      cancelAnimationFrame(frame);
      moveLayers();
    };
    const unsubscribe = subscribeMotion(syncMotion);
    syncMotion();
    syncVisibility();
    return () => {
      listeners.abort();
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, []);
  return <div className="starfield" ref={field} aria-hidden="true">{children}</div>;
}
