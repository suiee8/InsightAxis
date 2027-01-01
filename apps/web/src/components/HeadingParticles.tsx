"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { motionDisabled, seededRandom, subscribeMotion } from "@/lib/motion";
import { sampleFlight, starFlight } from "@/lib/star-flight";

function titlePoints(element: HTMLElement, count: number, next: () => number) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const bounds = range.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return [];

  const density = .5;
  const mask = document.createElement("canvas");
  mask.width = Math.ceil(bounds.width * density);
  mask.height = Math.ceil(bounds.height * density);
  const ctx = mask.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  ctx.scale(density, density);

  function paint(ctx: CanvasRenderingContext2D, text: string, rect: DOMRect) {
    const metrics = ctx.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
    const baseline = (rect.height + ascent - descent) / 2;
    ctx.fillText(text, rect.left - bounds.left, rect.top - bounds.top + baseline);
  }

  const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (textNodes.nextNode()) {
    const node = textNodes.currentNode;
    const text = node.textContent ?? "";
    if (!node.parentElement || !text.trim()) continue;
    const style = getComputedStyle(node.parentElement);
    ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
    if (!document.fonts.check(ctx.font, text)) return [];
    if ("letterSpacing" in ctx) ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    range.selectNodeContents(node);
    if (range.getClientRects().length === 1) {
      paint(ctx, text, range.getBoundingClientRect());
    } else {
      // Use the browser's actual character position when the text wraps.
      for (let index = 0; index < text.length; index++) {
        const letter = text[index]!;
        if (!letter.trim()) continue;
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        paint(ctx, letter, range.getBoundingClientRect());
      }
    }
  }

  const { data } = ctx.getImageData(0, 0, mask.width, mask.height);
  const ink: number[] = [];
  for (let pixel = 0; pixel < mask.width * mask.height; pixel++) {
    if (data[pixel * 4 + 3]! > 65) ink.push(pixel);
  }
  if (!ink.length) return [];

  return Array.from({ length: count }, () => {
    const pixel = ink[Math.floor(next() * ink.length)]!;
    return { x: bounds.left + (pixel % mask.width + .5) / density, y: bounds.top + (Math.floor(pixel / mask.width) + .5) / density };
  });
}

function drawFlare(path: Path2D, x: number, y: number, radius: number) {
  path.moveTo(x, y - radius * 3);
  path.quadraticCurveTo(x + radius * .13, y - radius * .18, x + radius * 2.2, y);
  path.quadraticCurveTo(x + radius * .15, y + radius * .15, x, y + radius * 3);
  path.quadraticCurveTo(x - radius * .14, y + radius * .15, x - radius * 2.2, y);
  path.quadraticCurveTo(x - radius * .18, y - radius * .15, x, y - radius * 3);
}

export function HeadingParticles({ children }: { children: ReactNode }) {
  const holder = useRef<HTMLSpanElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const root = holder.current;
    const canvas = surface.current;
    if (!root || !canvas || motionDisabled() || document.hidden) return;
    const intro = root.querySelector(".starfield-sparks")?.getAnimations()[0];
    // The CSS burst has already played if hydration arrived late.
    if (intro?.playState === "finished" || (typeof intro?.currentTime === "number" && intro.currentTime > 140)) return;

    const bounds = root.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    if (!bounds.width || bounds.bottom <= 0 || bounds.top >= viewportHeight) return;
    const next = seededRandom(2000);
    const mobile = viewportWidth <= 760;
    const parts = root.parentElement!.querySelectorAll<HTMLElement>("[data-entrance-title]");
    if (!parts.length) return;
    const count = Math.floor((mobile ? 156 : 288) / parts.length);
    const points = Array.from(parts, part => titlePoints(part, count, next)).flat();
    if (!points.length) return;
    const first = Math.min(...points.map(p => p.x));
    const span = Math.max(1, Math.max(...points.map(p => p.x)) - first);
    const stars = points.map((p, i) => starFlight(p, (p.x - first) / span, i, mobile, next));
    const end = Math.max(...stars.map(star => star.delay + star.duration));

    // Clip the buffer to the motion bounds and keep it anchored to the moving heading.
    const padding = 20;
    let left = viewportWidth, top = viewportHeight, right = 0, bottom = 0;
    for (const { x, y, dx, dy, bendX, bendY } of stars) {
      left = Math.min(left, x + Math.min(0, dx) + Math.min(0, bendX));
      top = Math.min(top, y + Math.min(0, dy) + Math.min(0, bendY));
      right = Math.max(right, x + Math.max(0, dx) + Math.max(0, bendX));
      bottom = Math.max(bottom, y + Math.max(0, dy) + Math.max(0, bendY));
    }
    left = Math.max(0, Math.floor(left - padding));
    top = Math.max(0, Math.floor(top - padding));
    const width = Math.min(viewportWidth, Math.ceil(right + padding)) - left;
    const height = Math.min(viewportHeight, Math.ceil(bottom + padding)) - top;
    const ctx = canvas.getContext("2d");
    if (!ctx || width <= 0 || height <= 0) return;
    const budget = mobile ? 420_000 : 1_000_000;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(budget / (width * height)));
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    Object.assign(canvas.style, {
      left: `${left - bounds.left}px`, top: `${top - bounds.top}px`, width: `${width}px`, height: `${height}px`,
    });
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.fillStyle = "white";

    let frame = 0;
    const listeners = new AbortController();
    const stop = () => {
      cancelAnimationFrame(frame);
      canvas.hidden = true;
      canvas.width = canvas.height = 1;
      listeners.abort();
      unsubscribe();
    };
    const unsubscribe = subscribeMotion(() => { if (motionDisabled()) stop(); });
    // Address bars on phones resize the viewport vertically while the page settles.
    window.addEventListener("resize", () => {
      if (document.documentElement.clientWidth !== viewportWidth) stop();
    }, { signal: listeners.signal });
    document.addEventListener("visibilitychange", stop, { signal: listeners.signal });

    const start = performance.now();
    const opacitySteps = 24;
    function draw(now: number) {
      if (!ctx || !canvas || !root) return;
      const elapsed = now - start;
      if (elapsed >= end) return stop();

      ctx.clearRect(0, 0, width, height);
      const paths: Path2D[] = [];
      for (const star of stars) {
        const point = sampleFlight(star, elapsed);
        if (!point) continue;
        const { radius, tail, slope } = point;
        const x = point.x - left, y = point.y - top;
        const step = Math.round(point.alpha * opacitySteps);
        if (!step) continue;
        const path = paths[step] ??= new Path2D();
        if (tail) {
          const dx = tail * (star.dx + star.bendX * slope);
          const dy = tail * (star.dy + star.bendY * slope);
          const scale = radius * .65 / Math.max(1, Math.hypot(dx, dy));
          const trail = paths[Math.ceil(step * .36)] ??= new Path2D();
          trail.moveTo(x - dy * scale, y + dx * scale);
          trail.lineTo(x + dx, y + dy);
          trail.lineTo(x + dy * scale, y - dx * scale);
          trail.closePath();
        }
        if (star.flare) drawFlare(path, x, y, radius);
        else {
          path.moveTo(x + radius, y);
          path.arc(x, y, radius, 0, Math.PI * 2);
        }
      }

      paths.forEach((path, step) => {
        ctx.globalAlpha = step / opacitySteps;
        ctx.fill(path);
      });
      if (paths.length && canvas.hidden) canvas.hidden = false;
      frame = requestAnimationFrame(draw);
    }

    root.dataset.glyphMotion = "true";
    frame = requestAnimationFrame(draw);
    return () => {
      stop();
      delete root.dataset.glyphMotion;
    };
  }, []);

  return (
    <span ref={holder} className="starfield-entrance" aria-hidden="true">
      <span className="starfield-entrance-fallback">{children}</span>
      <canvas ref={surface} className="starfield-glyphs" hidden />
    </span>
  );
}
