"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { motionDisabled, subscribeMotion } from "@/lib/motion";

const revealTargets = ".panel, .card, .ai-block, .evidence-panel, .status-card";

export function PageAssembly() {
  const pathname = usePathname();

  useEffect(() => {
    const shell = document.querySelector(".shell");
    if (!shell) return;

    const seen = new WeakSet<Element>();
    const animations = new Set<Animation>();
    let scanFrame = 0;
    const observer = new IntersectionObserver((entries) => {
      if (motionDisabled() || document.hidden) return;
      const visible = entries.filter(({ isIntersecting, intersectionRect }) =>
        isIntersecting && intersectionRect.width > 1 && intersectionRect.height > 1,
      );
      visible.sort((left, right) => left.boundingClientRect.top - right.boundingClientRect.top);
      visible.forEach(({ target }, index) => {
        observer.unobserve(target);
        seen.add(target);
        if (typeof target.animate !== "function") return;
        const reveal = target.animate(
          [
            { opacity: 0.78, transform: "translateY(8px)" },
            { opacity: 1, transform: "translateY(0)" },
          ],
          { duration: 320, delay: Math.min(index, 5) * 36, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
        animations.add(reveal);
        reveal.onfinish = () => animations.delete(reveal);
      });
    });
    const scan = () => {
      scanFrame = 0;
      if (motionDisabled() || document.hidden) return;
      shell.querySelectorAll(revealTargets).forEach((element) => {
        if (!seen.has(element)) observer.observe(element);
      });
    };
    const schedule = () => {
      if (!scanFrame) scanFrame = requestAnimationFrame(scan);
    };
    const changes = new MutationObserver((records) => {
      if (records.some((record) => Array.from(record.addedNodes).some((node) =>
        node instanceof HTMLElement && (node.matches(revealTargets) || node.querySelector(revealTargets)),
      ))) schedule();
    });
    const stop = () => {
      observer.disconnect();
      animations.forEach((animation) => animation.cancel());
      animations.clear();
    };
    const refresh = () => {
      if (motionDisabled() || document.hidden) stop();
      else schedule();
    };

    schedule();
    changes.observe(shell, { childList: true, subtree: true });
    document.addEventListener("visibilitychange", refresh);
    const unsubscribeMotion = subscribeMotion(refresh);
    return () => {
      changes.disconnect();
      stop();
      cancelAnimationFrame(scanFrame);
      document.removeEventListener("visibilitychange", refresh);
      unsubscribeMotion();
    };
  }, [pathname]);

  useEffect(() => {
    const main = document.querySelector<HTMLElement>("#main");
    if (!main || motionDisabled() || typeof main.animate !== "function") return;
    const transition = main.animate(
      [
        { opacity: 0.9, transform: "translateY(4px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 200, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
    );
    const unsubscribeMotion = subscribeMotion(() => {
      if (motionDisabled()) transition.cancel();
    });
    return () => {
      transition.cancel();
      unsubscribeMotion();
    };
  }, [pathname]);

  return null;
}
