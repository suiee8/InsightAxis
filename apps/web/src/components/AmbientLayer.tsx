"use client";

import { motionDisabled, subscribeMotion } from "@/lib/motion";
import "./ambient-waves.css";
import { useEffect, useRef } from "react";
import { DESIGN_TOKENS } from "@/lib/design-tokens";

type Quality = "full" | "reduced";

function withAlpha(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function drawContours(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  quality: Quality,
) {
  context.clearRect(0, 0, width, height);
  const white = DESIGN_TOKENS.colors.brand.white;
  const gold = DESIGN_TOKENS.colors.brand.accent;
  const paleGold = DESIGN_TOKENS.colors.brand.accentText;
  const ink = context.createLinearGradient(0, 0, width, height * 0.4);
  ink.addColorStop(0, withAlpha(white, 0.2));
  ink.addColorStop(0.2, withAlpha(gold, 0.54));
  ink.addColorStop(0.5, withAlpha(paleGold, 0.58));
  ink.addColorStop(0.8, withAlpha(gold, 0.54));
  ink.addColorStop(1, withAlpha(white, 0.2));

  context.save();
  context.strokeStyle = ink;
  context.shadowColor = withAlpha(gold, 0.5);
  context.shadowBlur = quality === "reduced" ? 4 : 8;
  const reduced = quality === "reduced";
  const layers = 3;
  const strands = reduced ? 3 : 5;
  const steps = reduced ? 64 : Math.min(144, Math.max(72, Math.ceil(width / 12)));

  for (let layer = 0; layer < layers; layer += 1) {
    const depth = (layer + 1) / layers;
    const baseY = height * (0.2 + layer * 0.3);
    const amplitude = height * (0.025 + depth * 0.018);
    const gap = height * (reduced ? 0.006 : 0.005);
    const speed = 0.34 + depth * 0.42;
    context.globalAlpha = 0.4 - depth * 0.04;
    context.lineWidth = 0.8 + depth * 0.3;

    for (let strand = 0; strand < strands; strand += 1) {
      const offset = (strand - (strands - 1) / 2) * gap;
      const phase = strand * 0.12 + layer * 1.7;
      context.beginPath();
      for (let step = 0; step <= steps; step += 1) {
        const progress = step / steps;
        const perspective = 0.28 + progress * 0.72;
        const swell = Math.sin(progress * Math.PI * 2.2 - time * speed + phase);
        const ripple = Math.sin(progress * Math.PI * 4.1 - time * (speed * 1.72) + phase * 0.6);
        const counter = Math.cos(progress * Math.PI * 1.4 + time * (speed * 0.48) - phase);
        const y = baseY + offset + amplitude * perspective * (0.68 * swell + 0.2 * ripple + 0.12 * counter);
        const x = progress * width;
        if (step === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
    }
  }

  context.shadowBlur = 0;
  context.globalAlpha = 0.12;
  context.lineWidth = 0.6;
  const vanishingX = width * 0.5;
  const vanishingY = height * 0.15;
  for (let ray = 0; ray <= 8; ray += 1) {
    const endX = width * ray / 8;
    context.beginPath();
    context.moveTo(vanishingX, vanishingY);
    context.lineTo(endX, height * 0.53);
    context.stroke();
  }
  for (let line = 1; line <= 4; line += 1) {
    const y = height * (0.18 + line * 0.075);
    context.beginPath();
    context.moveTo(0, y);
    context.quadraticCurveTo(vanishingX, y - height * 0.035, width, y);
    context.stroke();
  }

  context.globalAlpha = 0.5;
  context.strokeStyle = withAlpha(white, 0.32);
  context.lineWidth = 0.7;
  for (let y = 16, tick = 0; y < height * 0.72; y += 72, tick += 1) {
    const length = tick % 4 === 0 ? 9 : 5;
    context.beginPath();
    context.moveTo(12, y);
    context.lineTo(12 + length, y);
    context.moveTo(width - 12, y);
    context.lineTo(width - 12 - length, y);
    context.stroke();
  }
  context.restore();
}

export function AmbientLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let time = 0;
    let lastFrame = 0;
    let frame = 0;
    let slowFrames = 0;
    let quality: Quality = "full";
    let frozen = false;

    const resize = () => {
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.globalAlpha = 1;
      drawContours(context, width, height, time, quality);
    };

    const draw = (now: number) => {
      if (now - lastFrame < 1000 / 30) {
        frame = requestAnimationFrame(draw);
        return;
      }
      if (lastFrame) time += Math.min(now - lastFrame, 64) / 1000;
      lastFrame = now;
      const started = performance.now();
      drawContours(context, width, height, time, quality);
      const duration = performance.now() - started;
      slowFrames = duration > 24 ? slowFrames + 1 : Math.max(0, slowFrames - 1);

      if (slowFrames >= 6 && quality === "full") {
        quality = "reduced";
        slowFrames = 0;
      } else if (slowFrames >= 10) {
        frozen = true;
        frame = 0;
        return;
      }
      frame = requestAnimationFrame(draw);
    };

    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
    };
    const syncMotion = () => {
      stop();
      if (document.hidden) return;
      if (motionDisabled() || frozen) {
        drawContours(context, width, height, time, quality);
        return;
      }
      frame = requestAnimationFrame(draw);
    };
    const onResize = () => {
      width = document.documentElement.clientWidth;
      height = window.innerHeight;
      resize();
    };

    width = document.documentElement.clientWidth;
    height = window.innerHeight;
    resize();
    syncMotion();
    document.addEventListener("visibilitychange", syncMotion);
    const unsubscribeMotion = subscribeMotion(syncMotion);
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      stop();
      document.removeEventListener("visibilitychange", syncMotion);
      unsubscribeMotion();
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <div id="starfield" aria-hidden="true">
      <canvas className="ia-wave-canvas" ref={canvasRef} />
    </div>
  );
}
