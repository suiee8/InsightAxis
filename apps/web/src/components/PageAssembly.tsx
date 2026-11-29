"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const heading = 'h1, h2, h3, [data-build="title"]';
const blocks = [
  heading, "[data-build]", ".mast", ".footer", ".panel", ".chart-workspace", ".collection-hud",
  ".collection-nav", ".heatmap", ".ai-kpi-strip", ".ai-block", ".ai-form", ".evidence-panel",
  ".backtest-control-hub", ".page-intro > p",
].join(", ");
const limit = 280;
type Point = { x: number; y: number };
type Spark = {
  from: Point;
  to: Point;
  startsAt: number;
  duration: number;
  size: number;
};

function targets(element: HTMLElement, box: DOMRectReadOnly): Point[] {
  if (element.matches(heading)) {
    const letters: Point[] = [];
    const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = textNodes.nextNode(); node && letters.length < 60; node = textNodes.nextNode()) {
      const text = node.nodeValue ?? "";
      const step = Math.max(1, Math.ceil(text.length / 32));
      for (let i = 0; i < text.length && letters.length < 60; i += step) {
        if (!text[i]?.trim()) continue;
        range.setStart(node, i);
        range.setEnd(node, Math.min(text.length, i + step));
        const letter = range.getBoundingClientRect();
        if (!letter.width || !letter.height) continue;
        letters.push(
          { x: letter.left + letter.width * 0.35, y: letter.top + letter.height * 0.4 },
          { x: letter.left + letter.width * 0.68, y: letter.top + letter.height * 0.65 },
        );
      }
    }
    if (letters.length) return letters;
  }
  const n = box.width > 600 ? 7 : 4;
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

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const seen = new WeakSet<Element>();
    const fades = new Set<Animation>();
    let sparks: Spark[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let scanFrame = 0;
    let lastPaint = -Infinity;

    const resize = () => {
      width = document.documentElement.clientWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
      surface.width = Math.max(1, Math.round(width * ratio));
      surface.height = Math.max(1, Math.round(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.fillStyle = "#fff";
    };
    const draw = (now: number) => {
      if (now - lastPaint >= 30) {
        lastPaint = now;
        context.clearRect(0, 0, width, height);
        sparks = sparks.filter((spark) => now < spark.startsAt + spark.duration);
        for (const spark of sparks) {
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
        context.globalAlpha = 1;
      }
      frame = sparks.length ? requestAnimationFrame(draw) : 0;
    };
    const animate = (element: HTMLElement, box: DOMRectReadOnly, now: number, index: number) => {
      const delay = Math.min(7, index) * 32;
      for (const to of targets(element, box)) {
        if (sparks.length >= limit) break;
        if (to.x < 0 || to.x > width || to.y < 0 || to.y > height) continue;
        const angle = Math.random() * Math.PI * 2;
        const distance = 35 + Math.random() * Math.min(180, width / 4);
        sparks.push({
          from: { x: to.x + Math.cos(angle) * distance, y: to.y + Math.sin(angle) * distance },
          to,
          startsAt: now + delay + Math.random() * 65,
          duration: 390 + Math.random() * 180,
          size: 0.75 + Math.random() * 1.7,
        });
      }
      if (!element.contains(document.activeElement)) {
        const fade = element.animate([{ opacity: 0.22 }, { opacity: 1 }], {
          duration: 430, delay, easing: "ease-out", fill: "backwards",
        });
        fades.add(fade);
        fade.onfinish = () => { fades.delete(fade); };
      }
    };
    const observer = new IntersectionObserver((entries) => {
      if (motion.matches || document.hidden) return;
      const visible = entries.filter(({ isIntersecting, intersectionRect }) =>
        isIntersecting && intersectionRect.width > 1 && intersectionRect.height > 1,
      );
      visible.sort((left, right) => Number(right.target.matches(heading)) - Number(left.target.matches(heading)));
      const now = performance.now();
      visible.forEach(({ target, boundingClientRect }, index) => {
        observer.unobserve(target);
        seen.add(target);
        animate(target as HTMLElement, boundingClientRect, now, index);
      });
      if (!frame && sparks.length) frame = requestAnimationFrame(draw);
    });
    const scan = () => {
      scanFrame = 0;
      if (motion.matches || document.hidden) return;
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
      for (const fade of fades) fade.cancel();
      fades.clear();
      context.clearRect(0, 0, width, height);
    };
    const refresh = () => {
      if (motion.matches || document.hidden) still();
      else schedule();
    };

    resize();
    schedule();
    changes.observe(shell, { childList: true, subtree: true });
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", refresh);
    motion.addEventListener("change", refresh);
    return () => {
      changes.disconnect();
      still();
      cancelAnimationFrame(scanFrame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", refresh);
      motion.removeEventListener("change", refresh);
    };
  }, [pathname]);

  return <canvas id="formation" ref={canvas} aria-hidden="true" />;
}
