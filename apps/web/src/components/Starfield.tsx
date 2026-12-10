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
  const ratio = Math.min(window.devicePixelRatio || 1, 1.7);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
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
    x: rand(), y: rand(), depth: .15 + rand() * .87,
    radius: .41 + rand() ** 2.4 * .85, opacity: .18 + rand() ** 1.65 * .7,
    phase: rand() * 6.28, flare: index % 41 === 9,
  }));
}

const wrap = (value: number, size: number) => ((value % size) + size) % size - 20;

export function Starfield() {
  const surface = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = surface.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const listeners = new AbortController();
    const passive = { signal: listeners.signal, passive: true };
    let width = 0, height = 0, frame = 0, last = 0, time = 0;
    let pointerX = 0, pointerY = 0, smoothX = 0, smoothY = 0;
    let animated = !motionDisabled();
    let stars: ReturnType<typeof makeStars> = [];
    ctx.fillStyle = "white";

    function paint() {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      const scroll = animated ? window.scrollY : 0;
      for (const star of stars) {
        const x = wrap(star.x * (width + 40) - smoothX * star.depth * 12 + time * .38 * star.depth + 40, width + 40);
        const y = wrap(star.y * (height + 40) - smoothY * star.depth * 8 - scroll * star.depth * .104 + 20, height + 40);
        const alpha = star.opacity * (.84 + .16 * Math.sin(time * .27 + star.phase));
        ctx.globalAlpha = star.flare ? alpha * .87 : alpha;
        ctx.beginPath();
        if (star.flare) sparkle(ctx, x, y, Math.max(.72, star.radius) * 1.4);
        else ctx.arc(x, y, star.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function tick(now: number) {
      if (!animated || document.hidden) return;
      if (!last || now - last >= 1000 / 30 - 1) {
        const elapsed = last ? Math.min(.12, (now - last) / 1000) : 0;
        last = now;
        const smoothing = 1 - Math.exp(-elapsed * 5.7);
        smoothX += (pointerX - smoothX) * smoothing;
        smoothY += (pointerY - smoothY) * smoothing;
        time += elapsed;
        paint();
      }
      frame = requestAnimationFrame(tick);
    }

    function sync() {
      cancelAnimationFrame(frame);
      last = 0;
      if (document.hidden) return;
      paint();
      if (animated) frame = requestAnimationFrame(tick);
    }

    function resize() {
      if (!canvas || !ctx) return;
      width = document.documentElement.clientWidth;
      height = window.innerHeight;
      sizeCanvas(canvas, ctx, width, height);
      ctx.fillStyle = "white";
      stars = makeStars(width, height);
      sync();
    }

    window.addEventListener("pointermove", event => {
      if (!animated || event.pointerType === "touch") return;
      pointerX = 2 * event.clientX / window.innerWidth - 1;
      pointerY = 2 * event.clientY / window.innerHeight - 1;
    }, passive);
    window.addEventListener("resize", resize, passive);
    document.addEventListener("visibilitychange", sync, passive);
    const unsubscribe = subscribeMotion(() => {
      animated = !motionDisabled();
      if (!animated) pointerX = pointerY = smoothX = smoothY = time = 0;
      sync();
    });
    resize();
    return () => {
      listeners.abort();
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, []);
  return <canvas className="starfield" ref={surface} aria-hidden="true" />;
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
    document.body.append(canvas);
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
      sizeCanvas(canvas, ctx, width, height);
      ctx.fillStyle = "white";
      window.addEventListener("scroll", stop, { passive: true, signal: listeners.signal });
      const start = performance.now();
      const draw = (now: number) => {
        ctx.clearRect(0, 0, width, height);
        if (now - start >= 890 || document.hidden) {
          stop();
          return;
        }
        for (const p of particles) {
          const progress = (now - start - p.delay) / p.duration;
          if (progress <= 0 || progress >= 1) continue;
          const remaining = (1 - progress) ** 2.35;
          const zoom = 800 / (800 - p.depth * remaining);
          const x = width / 2 + (p.x + (p.originX - p.x) * remaining) * zoom;
          const y = height / 2 + (p.y + (p.originY - p.y) * remaining) * zoom;
          const size = p.size * zoom * (.7 + remaining * 1.35);
          ctx.globalAlpha = p.opacity * Math.min(1, progress * 8) * Math.min(1, (1 - progress) / .21);
          ctx.beginPath();
          if (p.flare) sparkle(ctx, x, y, size);
          else ctx.arc(x, y, size * .5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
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
