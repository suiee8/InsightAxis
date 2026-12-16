"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { motionDisabled, seededRandom, subscribeMotion } from "@/lib/motion";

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
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText(text);
    const baseline = (rect.height + fontBoundingBoxAscent - fontBoundingBoxDescent) / 2;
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
    if (!root || !canvas || motionDisabled() || document.hidden || matchMedia("(max-width: 760px)").matches) return;
    const intro = root.querySelector(".starfield-sparks")?.getAnimations()[0];
    // The CSS burst has already played if hydration arrived late.
    if (intro?.playState === "finished" || (typeof intro?.currentTime === "number" && intro.currentTime > 140)) return;

    const bounds = root.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    if (!bounds.width || bounds.bottom <= 0 || bounds.top >= viewportHeight) return;
    const next = seededRandom(2000);
    const mobile = viewportWidth < 600;
    const centerX = viewportWidth / 2;
    const centerY = viewportHeight / 2;
    const particles = Array.from(root.parentElement!.querySelectorAll<HTMLElement>("[data-entrance-title]"),
      part => titlePoints(part, mobile ? 110 : 160, next).map(({ x, y }, index) => {
        const angle = next() * Math.PI * 2;
        const depth = (next() - .17) * 440;
        const spread = mobile ? 50 + next() * 150 : 75 + next() * 260;
        const startX = x + Math.cos(angle) * spread;
        const startY = y + Math.sin(angle) * spread * .6 + 42;
        return {
          x, y, startX, startY, depth,
          targetX: x - centerX, targetY: y - centerY,
          originX: (startX - centerX) * (1 - depth / 800), originY: (startY - centerY) * (1 - depth / 800),
          delay: next() * 92, duration: 540 + next() * 240,
          size: .62 + next() ** 1.7 * 2.55, opacity: .34 + next() * .58, flare: index % 9 === 0,
        };
      }),
    );
    if (particles.some(part => !part.length)) return;
    const stars = particles.flat();
    if (!stars.length) return;

    // Clip the buffer to the motion bounds and keep it anchored to the moving heading.
    const padding = 40;
    let left = viewportWidth, top = viewportHeight, right = 0, bottom = 0;
    for (const { x, y, startX, startY } of stars) {
      left = Math.min(left, x, startX);
      top = Math.min(top, y, startY);
      right = Math.max(right, x, startX);
      bottom = Math.max(bottom, y, startY);
    }
    left = Math.max(0, Math.floor(left - padding));
    top = Math.max(0, Math.floor(top - padding));
    const width = Math.min(viewportWidth, Math.ceil(right + padding)) - left;
    const height = Math.min(viewportHeight, Math.ceil(bottom + padding)) - top;
    const ctx = canvas.getContext("2d");
    if (!ctx || width <= 0 || height <= 0) return;
    const ratio = Math.min(devicePixelRatio, 1.7, Math.sqrt(1_000_000 / (width * height)));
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
      listeners.abort();
      unsubscribe();
    };
    const unsubscribe = subscribeMotion(() => { if (motionDisabled()) stop(); });
    window.addEventListener("resize", stop, { signal: listeners.signal });
    document.addEventListener("visibilitychange", stop, { signal: listeners.signal });

    const start = performance.now() - 18;
    const opacitySteps = 24;
    function draw(now: number) {
      if (!ctx || !canvas || !root) return;
      const elapsed = now - start;
      if (elapsed >= 890) return stop();

      ctx.clearRect(0, 0, width, height);
      const paths: Path2D[] = [];
      for (const star of stars) {
        const progress = (elapsed - star.delay) / star.duration;
        if (progress <= 0 || progress >= 1) continue;
        const remaining = (1 - progress) ** 2.35;
        const zoom = 800 / (800 - star.depth * remaining);
        const x = centerX - left + (star.targetX + (star.originX - star.targetX) * remaining) * zoom;
        const y = centerY - top + (star.targetY + (star.originY - star.targetY) * remaining) * zoom;
        const size = star.size * zoom * (.7 + remaining * 1.35);
        const alpha = star.opacity * Math.min(1, progress * 8) * Math.min(1, (1 - progress) / .21);
        const step = Math.round(alpha * opacitySteps);
        if (!step) continue;
        const path = paths[step] ??= new Path2D();
        if (star.flare) drawFlare(path, x, y, size);
        else {
          path.moveTo(x + size * .5, y);
          path.arc(x, y, size * .5, 0, Math.PI * 2);
        }
      }

      paths.forEach((path, step) => {
        ctx.globalAlpha = step / opacitySteps;
        ctx.fill(path);
      });
      if (paths.length && canvas.hidden) {
        canvas.hidden = false;
        root.dataset.glyphMotion = "true";
      }
      frame = requestAnimationFrame(draw);
    }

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
