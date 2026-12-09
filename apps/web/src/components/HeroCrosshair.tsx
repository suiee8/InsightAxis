"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { motionDisabled, subscribeMotion } from "@/lib/motion";

const HERO = ".project-intro, .page-intro, .atlas-intro, .dash-head";

export function HeroCrosshair() {
  const pathname = usePathname();

  useEffect(() => {
    let hero: HTMLElement | null = null;
    let mark: HTMLSpanElement | null = null;
    let idleHandle: number | undefined;
    let timeoutHandle: number | undefined;

    const cleanupHero = () => {
      hero?.removeEventListener("pointermove", move);
      hero?.removeEventListener("pointerleave", leave);
      hero?.removeAttribute("data-pointer-active");
      mark?.remove();
      hero = null;
      mark = null;
    };
    const move = (event: PointerEvent) => {
      if (!hero || !mark || event.pointerType !== "mouse" || motionDisabled()) return;
      const bounds = hero.getBoundingClientRect();
      mark.style.setProperty("--pointer-x", `${event.clientX - bounds.left}px`);
      mark.style.setProperty("--pointer-y", `${event.clientY - bounds.top}px`);
      hero.dataset.pointerActive = "true";
    };
    const leave = () => hero?.removeAttribute("data-pointer-active");
    const install = () => {
      cleanupHero();
      hero = document.querySelector<HTMLElement>(HERO);
      if (!hero) return;
      mark = document.createElement("span");
      mark.className = "hero-crosshair";
      mark.setAttribute("aria-hidden", "true");
      hero.append(mark);
      hero.addEventListener("pointermove", move, { passive: true });
      hero.addEventListener("pointerleave", leave, { passive: true });
    };
    const schedule = () => {
      if (typeof window.requestIdleCallback === "function") {
        idleHandle = window.requestIdleCallback(install, { timeout: 500 });
      } else {
        timeoutHandle = window.setTimeout(install, 250);
      }
    };
    const start = () => {
      if (document.readyState === "complete") schedule();
      else window.addEventListener("load", schedule, { once: true });
    };
    const unsubscribeMotion = subscribeMotion(() => {
      if (motionDisabled()) leave();
    });

    start();
    return () => {
      window.removeEventListener("load", schedule);
      if (idleHandle !== undefined && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleHandle);
      if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
      unsubscribeMotion();
      cleanupHero();
    };
  }, [pathname]);

  return null;
}
