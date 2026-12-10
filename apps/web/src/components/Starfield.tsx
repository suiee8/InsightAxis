"use client";

import { useEffect, useRef, type RefObject } from "react";
import { motionDisabled, subscribeMotion } from "@/lib/motion";

// The reference uses a seeded field so desktop and mobile resize without random jumps.
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function sizeCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, width: number, height: number) {
  const ratio = Math.min(window.devicePixelRatio || 1, 1.7, Math.sqrt(2_400_000 / (width * height)));
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function sparkle(ctx: CanvasRenderingContext2D | Path2D, x: number, y: number, radius: number) {
  ctx.moveTo(x, y - radius * 3);
  ctx.quadraticCurveTo(x + radius * .13, y - radius * .18, x + radius * 2.2, y);
  ctx.quadraticCurveTo(x + radius * .15, y + radius * .15, x, y + radius * 3);
  ctx.quadraticCurveTo(x - radius * .14, y + radius * .15, x - radius * 2.2, y);
  ctx.quadraticCurveTo(x - radius * .18, y - radius * .15, x, y - radius * 3);
}

function makeStars(width: number, height: number) {
  const rand = random(4871);
  const referenceCount = Math.min(305, Math.max(75, Math.round(width * height / 4500)));
  return Array.from({ length: Math.round(referenceCount * 1.65) }, (_, index) => ({
    x: rand(), y: rand(), layer: Math.floor(rand() * 3),
    radius: .41 + rand() ** 2.4 * .85, opacity: .18 + rand() ** 1.65 * .7,
    flare: index % 41 === 9,
  }));
}

const depths = [.32, .65, 1];

export function Starfield() {
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = field.current;
    if (!root) return;
    const layers = [...root.querySelectorAll("canvas")].map(canvas => ({
      canvas, ctx: canvas.getContext("2d"), layer: canvas.parentElement!,
    }));

    const listeners = new AbortController();
    const passive = { signal: listeners.signal, passive: true };
    let width = 0, height = 0, ratio = 0, frame = 0;
    let pointerX = 0, pointerY = 0;
    let animated = !motionDisabled();

    function resize() {
      const { clientWidth, clientHeight } = layers[0]!.layer;
      if (!clientWidth || !clientHeight) return;
      if (width === clientWidth && height === clientHeight && ratio === window.devicePixelRatio) return;
      width = clientWidth;
      height = clientHeight;
      ratio = window.devicePixelRatio;
      for (const { canvas, ctx } of layers) {
        if (!ctx) continue;
        sizeCanvas(canvas, ctx, width, height);
        ctx.fillStyle = "white";
      }
      for (const star of makeStars(width, height)) {
        const ctx = layers[star.layer]?.ctx;
        if (!ctx) continue;
        const x = star.x * width;
        const y = star.y * height;
        ctx.globalAlpha = star.opacity * (star.flare ? .87 : 1);
        ctx.beginPath();
        if (star.flare) sparkle(ctx, x, y, Math.max(.72, star.radius) * 1.4);
        else ctx.arc(x, y, star.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function moveLayers() {
      frame = 0;
      const x = animated ? -pointerX * 12 : 0;
      const y = animated ? -pointerY * 8 - Math.min(18, Math.max(0, window.scrollY) * .025) : 0;
      layers.forEach(({ layer }, index) => {
        const depth = depths[index]!;
        layer.style.transform = `translate3d(${x * depth}px, ${y * depth}px, 0)`;
      });
    }

    function queueMove() {
      if (!frame && animated && !document.hidden) frame = requestAnimationFrame(moveLayers);
    }

    const syncVisibility = () => { root.dataset.paused = String(document.hidden); };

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
    window.addEventListener("resize", resize, passive);
    document.addEventListener("visibilitychange", syncVisibility, passive);
    const syncMotion = () => {
      animated = !motionDisabled();
      root.dataset.motion = animated ? "on" : "off";
      if (!animated) pointerX = pointerY = 0;
      cancelAnimationFrame(frame);
      moveLayers();
    };
    const unsubscribe = subscribeMotion(syncMotion);
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    resize();
    syncMotion();
    syncVisibility();
    return () => {
      listeners.abort();
      unsubscribe();
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div className="starfield" ref={field} aria-hidden="true">
      {depths.map((depth) => (
        <div className="starfield-layer" key={depth}>
          <canvas className="starfield-surface" />
        </div>
      ))}
    </div>
  );
}

function titlePoints(element: HTMLElement, count: number, rand: () => number) {
  const bounds = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const density = .38;
  const mask = document.createElement("canvas");
  mask.width = Math.ceil(bounds.width * density) + 3;
  mask.height = Math.ceil(bounds.height * density) + 3;
  const ctx = mask.getContext("2d", { willReadFrequently: true });
  if (!ctx || !bounds.width || !bounds.height) return [];
  ctx.scale(density, density);
  ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
  if ("letterSpacing" in ctx) ctx.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
  const label = element.textContent.trim();
  const { actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = ctx.measureText(label);
  ctx.fillText(label, 0, (bounds.height + ascent - descent) / 2);
  const { data } = ctx.getImageData(0, 0, mask.width, mask.height);
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < count * 26 && points.length < count; i++) {
    const x = Math.floor(rand() * mask.width);
    const y = Math.floor(rand() * mask.height);
    if (data[(y * mask.width + x) * 4 + 3]! > 65) points.push({ x: bounds.left + x / density, y: bounds.top + y / density });
  }
  return points;
}

export function StarfieldEntrance({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  useEffect(() => {
    if (motionDisabled()) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.className = "starfield-entrance";
    canvas.setAttribute("aria-hidden", "true");
    let frame = 0;
    const listeners = new AbortController();
    const stop = () => {
      listeners.abort();
      cancelAnimationFrame(frame);
      canvas.remove();
    };

    void document.fonts.ready.then(() => {
      const title = heading.current;
      if (listeners.signal.aborted || document.hidden || !title) return stop();
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      const bounds = title.getBoundingClientRect();
      if (bounds.bottom < 0 || bounds.top > height) return stop();
      const rand = random(2000);
      const count = width < 600 ? 80 : 137;
      const particles = [...title.querySelectorAll<HTMLElement>("[data-entrance-title]")].flatMap(element =>
        titlePoints(element, count, rand).map(({ x, y }, index) => {
          const angle = rand() * Math.PI * 2;
          const depth = (rand() - .17) * 440;
          const spread = width < 600 ? 50 + rand() * 150 : 75 + rand() * 260;
          return {
            x: x - width / 2, y: y - height / 2,
            originX: (x - width / 2 + Math.cos(angle) * spread) * (1 - depth / 800),
            originY: (y - height / 2 + Math.sin(angle) * spread * .6 + 42) * (1 - depth / 800),
            depth, delay: rand() * 92, duration: 540 + rand() * 240,
            size: .62 + rand() ** 1.7 * 2.55, opacity: .34 + rand() * .58, flare: index % 9 === 0,
          };
        }),
      );
      if (!particles.length) return stop();
      // Each projected path stays between its two endpoints. Allow room for the largest flare.
      let left = width, top = height, right = 0, bottom = 0;
      for (const p of particles) {
        const zoom = 800 / (800 - p.depth);
        left = Math.min(left, width / 2 + Math.min(p.x, p.originX * zoom));
        right = Math.max(right, width / 2 + Math.max(p.x, p.originX * zoom));
        top = Math.min(top, height / 2 + Math.min(p.y, p.originY * zoom));
        bottom = Math.max(bottom, height / 2 + Math.max(p.y, p.originY * zoom));
      }
      const padding = 40;
      left = Math.max(0, Math.floor(left - padding));
      top = Math.max(0, Math.floor(top - padding));
      const canvasWidth = Math.min(width, Math.ceil(right + padding)) - left;
      const canvasHeight = Math.min(height, Math.ceil(bottom + padding)) - top;
      if (canvasWidth <= 0 || canvasHeight <= 0) return stop();
      Object.assign(canvas.style, {
        left: `${left}px`, top: `${top}px`, width: `${canvasWidth}px`, height: `${canvasHeight}px`,
      });
      sizeCanvas(canvas, ctx, canvasWidth, canvasHeight);
      ctx.fillStyle = "white";
      const passive = { passive: true, signal: listeners.signal };
      window.addEventListener("scroll", stop, passive);
      document.addEventListener("visibilitychange", stop, passive);
      document.body.append(canvas);
      const opacitySteps = 24;
      let start: number | undefined;
      const draw = (now: number) => {
        start ??= now;
        const elapsed = now - start;
        if (elapsed >= 890 || document.hidden) return stop();
        ctx.clearRect(0, 0, canvasWidth, canvasHeight);
        const paths: Path2D[] = [];
        for (const p of particles) {
          const progress = (elapsed - p.delay) / p.duration;
          if (progress <= 0 || progress >= 1) continue;
          const remaining = (1 - progress) ** 2.35;
          const zoom = 800 / (800 - p.depth * remaining);
          const x = width / 2 - left + (p.x + (p.originX - p.x) * remaining) * zoom;
          const y = height / 2 - top + (p.y + (p.originY - p.y) * remaining) * zoom;
          const size = p.size * zoom * (.7 + remaining * 1.35);
          const alpha = p.opacity * Math.min(1, progress * 8) * Math.min(1, (1 - progress) / .21);
          const step = Math.round(alpha * opacitySteps);
          if (!step) continue;
          const path = paths[step] ??= new Path2D();
          if (p.flare) sparkle(path, x, y, size);
          else {
            path.moveTo(x + size * .5, y);
            path.arc(x, y, size * .5, 0, Math.PI * 2);
          }
        }
        paths.forEach((path, step) => {
          ctx.globalAlpha = step / opacitySteps;
          ctx.fill(path);
        });
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    });
    const unsubscribe = subscribeMotion(() => { if (motionDisabled()) stop(); });
    window.addEventListener("resize", stop, { signal: listeners.signal });
    return () => {
      stop();
      unsubscribe();
    };
  }, [heading]);
  return null;
}
