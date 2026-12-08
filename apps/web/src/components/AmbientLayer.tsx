"use client";

import { useEffect, useRef } from "react";

const starCount = 120;
const margin = 24;

export function AmbientLayer() {
  const layerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!layer || !canvas || !context) return;

    let x = 0;
    let y = 0;
    let targetX = 0;
    let targetY = 0;
    let previous = 0;
    let frame = 0;

    // Paint the stars once per resize. The compositor moves the resulting layer.
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const paint = () => {
      const width = document.documentElement.clientWidth + margin * 2;
      const height = window.innerHeight + margin * 2;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      // Static accents share the star texture, so pointer movement only composites it.
      for (const [x, y, length, tilt] of [[0.08, 0.22, 0.11, -0.36], [0.78, 0.12, 0.13, -0.42], [0.63, 0.84, 0.09, -0.36]] as const) {
        const x1 = x * width, y1 = y * height;
        const dx = Math.min(width * length, 170);
        const gradient = context.createLinearGradient(x1, y1, x1 + dx, y1 + dx * tilt);
        gradient.addColorStop(0, "transparent");
        gradient.addColorStop(0.72, "rgba(146,187,244,0.32)");
        gradient.addColorStop(1, "transparent");
        context.strokeStyle = gradient;
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x1 + dx, y1 + dx * tilt);
        context.stroke();
      }
      context.fillStyle = "#fff";
      for (let index = 0; index < starCount; index++) {
        const starX = ((index * 0.61803398875) % 1) * width;
        const starY = ((index * 0.41421356237) % 1) * height;
        const size = index % 13 === 0 ? 2 : 1;
        context.globalAlpha = 0.18 + ((index * 0.7548776) % 1) * 0.55;
        context.fillRect(starX, starY, size, size);
      }
    };

    const settle = (now: number) => {
      const dt = previous ? Math.min(now - previous, 50) : 16;
      previous = now;
      const blend = 1 - Math.exp(-dt / 96);
      x += (targetX - x) * blend;
      y += (targetY - y) * blend;
      const moving = Math.abs(targetX - x) + Math.abs(targetY - y) > 0.08;
      layer.style.transform = `translate3d(${moving ? x : targetX}px, ${moving ? y : targetY}px, 0)`;
      frame = moving ? requestAnimationFrame(settle) : 0;
      if (!frame) previous = 0;
    };

    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch" || reduced.matches) return;
      targetX = (event.clientX / window.innerWidth - 0.5) * 20;
      targetY = (event.clientY / window.innerHeight - 0.5) * 16;
      if (!frame) frame = requestAnimationFrame(settle);
    };

    paint();
    window.addEventListener("resize", paint, { passive: true });
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", paint);
      window.removeEventListener("pointermove", move);
    };
  }, []);

  return (
    <div id="starfield" aria-hidden="true">
      <div className="starfield-parallax" ref={layerRef}>
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}
