"use client";

import "./ambient-waves.css";
import { useEffect, useRef } from "react";

const starCount = 56;

export function AmbientLayer() {
  const upperRef = useRef<HTMLCanvasElement>(null);
  const lowerRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const upperCanvas = upperRef.current;
    const lowerCanvas = lowerRef.current;
    if (!canvas || !context || !upperCanvas || !lowerCanvas) return;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let time = 0;
    let previous = 0;
    let frame = 0;
    let drawWaves: () => void;

    const paint = () => {
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);

      const ribbon = (surface: HTMLCanvasElement, upper: boolean) => {
        surface.width = canvas.width;
        surface.height = Math.ceil(canvas.height / 2);
        const ctx = surface.getContext("2d");
        if (!ctx) return () => {};
        const h = surface.height / ratio;
        ctx.setTransform(surface.width / width, 0, 0, ratio, 0, 0);
        const ink = ctx.createLinearGradient(0, 0, width, 0);
        ink.addColorStop(0, upper ? "#ededed40" : "#ededed80");
        ink.addColorStop(.46, "#ededed30");
        ink.addColorStop(.82, upper ? "#f5f5f5ac" : "#ededed58");
        ink.addColorStop(1, "#ededed46");
        ctx.strokeStyle = ink;
        ctx.lineWidth = .8;
        const strands = width < 650 ? 30 : 46;
        const steps = Math.min(180, Math.max(64, Math.ceil(width / 10)));
        const midline = new Float32Array(steps + 1);
        const spread = new Float32Array(steps + 1);
        const bend = new Float32Array(steps + 1);
        return () => {
          const t = upper ? time : time * .82 + 4;
          for (let i = 0; i <= steps; i++) {
            const x = 2 * Math.PI * i / steps;
            // The short ripple overtakes the swell. A slower counter-wave
            // changes the local amplitude and twists the ribbon through itself.
            const swell = Math.sin(x - .39 * t);
            const ripple = Math.sin(2.3 * x - 1.48 * t);
            const counter = Math.cos(1.4 * x + .57 * t);
            midline[i] = h * (.5 + swell * (.18 + .055 * counter) + .077 * ripple);
            spread[i] = h * (.11 * Math.cos(x - .39 * t) + .052 * counter);
            bend[i] = h * .055 * Math.sin(2 * x - .91 * t);
          }
          ctx.clearRect(0, 0, width, h);
          ctx.beginPath();
          for (let strand = 0; strand < strands; strand++) {
            const depth = 2 * strand / (strands - 1) - 1;
            for (let i = 0; i <= steps; i++) {
              const y = midline[i]! + depth * spread[i]! + (1 - depth * depth) * bend[i]!;
              if (i === 0) ctx.moveTo(0, y);
              else ctx.lineTo(i * width / steps, y);
            }
          }
          ctx.stroke();
        };
      };
      const upper = ribbon(upperCanvas, true);
      const lower = ribbon(lowerCanvas, false);
      drawWaves = () => { upper(); lower(); };
      drawWaves();
      context.fillStyle = "#fff";
      for (let index = 0; index < starCount; index++) {
        const starX = ((index * 0.61803398875) % 1) * width;
        const starY = ((index * 0.41421356237) % 1) * height;
        const size = index % 13 === 0 ? 2 : 1;
        context.globalAlpha = 0.18 + ((index * 0.7548776) % 1) * 0.55;
        context.fillRect(starX, starY, size, size);
      }
    };

    const animate = (now: number) => {
      if (previous) time += Math.min(now - previous, 64) / 1000;
      previous = now;
      drawWaves();
      frame = requestAnimationFrame(animate);
    };
    const syncMotion = () => {
      cancelAnimationFrame(frame);
      previous = 0;
      if (!document.hidden && !reduced.matches) frame = requestAnimationFrame(animate);
    };
    paint();
    syncMotion();
    document.addEventListener("visibilitychange", syncMotion);
    reduced.addEventListener("change", syncMotion);
    window.addEventListener("resize", paint, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", syncMotion);
      reduced.removeEventListener("change", syncMotion);
      window.removeEventListener("resize", paint);
    };
  }, []);

  return (
    <div id="starfield" aria-hidden="true">
      <div className="ia-wave-layer">
        <canvas className="ia-wave-stars" ref={canvasRef} />
        <canvas className="ia-wave-upper" ref={upperRef} />
        <canvas className="ia-wave-lower" ref={lowerRef} />
      </div>
    </div>
  );
}
