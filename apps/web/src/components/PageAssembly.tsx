"use client";

import { motionDisabled, subscribeMotion } from "@/lib/motion";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

const heading = 'h1, h2, h3, [data-build="title"]';
const blocks = [
  heading, "[data-build]", ".mast", ".footer", ".panel", ".chart-workspace", ".collection-hud",
  ".collection-nav", ".heatmap", ".ai-kpi-strip", ".ai-block", ".ai-form", ".evidence-panel",
  ".backtest-control-hub", ".page-intro > p",
].join(", ");
const limit = 110;
type Point = { x: number; y: number };
type Spark = {
  from: Point;
  to: Point;
  startsAt: number;
  duration: number;
  size: number;
};

function targets(element: HTMLElement, box: DOMRectReadOnly): Point[] {
  const n = element.matches(heading) ? 5 : 3;
  return Array.from({ length: n }, (_, index) => {
    const fraction = (index + 0.5) / n;
    return [
      { x: box.left + box.width * fraction, y: box.top },
      { x: box.right - box.width * fraction, y: box.bottom },
      { x: box.left, y: box.top + box.height * fraction },
      { x: box.right, y: box.bottom - box.height * fraction },
    ];
  }).flat();
}

export function PageAssembly() {
  const pathname = usePathname();
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext("2d");
    const shell = document.querySelector(".shell");
    if (!surface || !context || !shell) return;

    const seen = new WeakSet<Element>();
    const revealAnimations = new Set<Animation>();
    let sparks: Spark[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let scanFrame = 0;

    const resize = () => {
      width = document.documentElement.clientWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
      surface.width = Math.max(1, Math.round(width * ratio));
      surface.height = Math.max(1, Math.round(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.fillStyle = DESIGN_TOKENS.colors.brand.accent;
    };
    const draw = (now: number) => {
      context.clearRect(0, 0, width, height);
      let remaining = 0;
      for (const spark of sparks) {
        if (now >= spark.startsAt + spark.duration) continue;
        sparks[remaining++] = spark;
        const time = (now - spark.startsAt) / spark.duration;
        if (time < 0) continue;
        const distance = (1 - time) ** 3;
        const x = spark.to.x + (spark.from.x - spark.to.x) * distance;
        const y = spark.to.y + (spark.from.y - spark.to.y) * distance;
        const radius = spark.size * (0.6 + distance);
        context.globalAlpha = Math.min(0.85, time * 6, (1 - time) * 5);
        context.fillRect(x - radius, y - 0.35, radius * 2, 0.7);
        context.fillRect(x - 0.35, y - radius, 0.7, radius * 2);
      }
      sparks.length = remaining;
      context.globalAlpha = 1;
      frame = sparks.length ? requestAnimationFrame(draw) : 0;
    };
    const animate = (element: HTMLElement, box: DOMRectReadOnly, now: number, index: number) => {
      const delay = Math.min(5, index) * 16;
      for (const to of targets(element, box)) {
        if (sparks.length >= limit) break;
        if (to.x < 0 || to.x > width || to.y < 0 || to.y > height) continue;
        const angle = Math.random() * Math.PI * 2;
        const distance = 35 + Math.random() * Math.min(180, width / 4);
        sparks.push({
          from: { x: to.x + Math.cos(angle) * distance, y: to.y + Math.sin(angle) * distance },
          to,
          startsAt: now + delay + Math.random() * 65,
          duration: 440 + Math.random() * 120,
          size: 0.75 + Math.random() * 1.7,
        });
      }
    };
    const observer = new IntersectionObserver((entries) => {
      if (motionDisabled() || document.hidden) return;
      const visible = entries.filter(({ isIntersecting, intersectionRect }) =>
        isIntersecting && intersectionRect.width > 1 && intersectionRect.height > 1,
      );
      visible.sort((left, right) => Number(right.target.matches(heading)) - Number(left.target.matches(heading)));
      const now = performance.now();
      visible.forEach(({ target, boundingClientRect }, index) => {
        observer.unobserve(target);
        seen.add(target);
        if (target.matches(".panel, .card, .ai-block, .evidence-panel, .status-card")) {
          const reveal = (target as HTMLElement).animate(
            [
              { opacity: 0.78, transform: "translateY(8px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            { duration: 320, delay: Math.min(index, 5) * 36, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
          );
          revealAnimations.add(reveal);
          reveal.onfinish = () => revealAnimations.delete(reveal);
        }
        animate(target as HTMLElement, boundingClientRect, now, index);
      });
      if (!frame && sparks.length) frame = requestAnimationFrame(draw);
    });
    const scan = () => {
      scanFrame = 0;
      if (motionDisabled() || document.hidden) return;
      shell.querySelectorAll(blocks).forEach((element) => {
        if (!seen.has(element)) observer.observe(element);
      });
    };
    const schedule = () => {
      if (!scanFrame) scanFrame = requestAnimationFrame(scan);
    };
    const changes = new MutationObserver((records) => {
      if (records.some((record) => Array.from(record.addedNodes).some((node) =>
        node instanceof HTMLElement && (node.matches(blocks) || node.querySelector(blocks)),
      ))) schedule();
    });
    const still = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
      sparks = [];
      revealAnimations.forEach((animation) => animation.cancel());
      revealAnimations.clear();
      context.clearRect(0, 0, width, height);
    };
    const refresh = () => {
      if (motionDisabled() || document.hidden) still();
      else schedule();
    };

    resize();
    schedule();
    changes.observe(shell, { childList: true, subtree: true });
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", refresh);
    const unsubscribeMotion = subscribeMotion(refresh);
    return () => {
      changes.disconnect();
      still();
      cancelAnimationFrame(scanFrame);
      window.removeEventListener("resize", resize);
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

  return <canvas id="formation" ref={canvas} aria-hidden="true" />;
}
