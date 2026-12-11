"use client";

import { useEffect, useRef } from "react";
import { OrthographicCamera } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { motionDisabled, subscribeMotion } from "@/lib/motion";
import type { BullFrame, BullRenderEvent, BullRenderMessage } from "./bull-scene";

export default function BullCanvas({ onReady }: { onReady(ready: boolean): void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const node = element;

    const lifetime = new AbortController();
    const { signal } = lifetime;
    const modelUrl = new URL("/atlas-bull.glb", window.location.href).href;
    const camera = new OrthographicCamera();
    camera.position.set(6.15, 1.34, 5.34);
    const controls = new OrbitControls(camera, node);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.autoRotateSpeed = .65;
    controls.minPolarAngle = Math.PI * .30;
    controls.maxPolarAngle = Math.PI * .60;
    controls.update();

    let canvas: HTMLCanvasElement | undefined;
    let worker: Worker | undefined;
    let local: { draw(frame: BullFrame): void; dispose(): void } | undefined;
    let drawSurface: ((frame: BullFrame) => void) | undefined;
    let ready = false, presented = false, visible = false, inFlight = false, dirty = true;
    let frame = 0, lastFrame = 0, yaw = 0;
    let size: Pick<BullFrame, "width" | "height" | "pixelRatio"> | undefined;

    function schedule() {
      if (!signal.aborted && ready && visible && !document.hidden && !inFlight && !frame) {
        frame = requestAnimationFrame(draw);
      }
    }

    function requestDraw() {
      dirty = true;
      schedule();
    }

    function draw(now: number) {
      frame = 0;
      if (!ready || !visible || document.hidden || !drawSurface || !size) return;
      if (!dirty && lastFrame && now - lastFrame < 1000 / 30 - 1) {
        schedule();
        return;
      }
      inFlight = true;
      controls.update(lastFrame ? Math.min((now - lastFrame) / 1000, .05) : 0);
      lastFrame = now;
      dirty = false;
      drawSurface({ ...size, eye: camera.position.toArray(), yaw });
    }

    function detachSurface() {
      ready = presented = inFlight = false;
      drawSurface = undefined;
      worker?.terminate();
      worker = undefined;
      local?.dispose();
      local = undefined;
      canvas?.remove();
    }

    function notify(event: BullRenderEvent) {
      if (signal.aborted) return;
      if (event === "failed") {
        const wasWorker = Boolean(worker);
        detachSurface();
        onReady(false);
        if (wasWorker) startLocal();
      } else if (event === "lost") {
        ready = presented = inFlight = false;
        onReady(false);
      } else if (event === "ready") {
        ready = true;
        requestDraw();
      } else {
        inFlight = false;
        if (!ready) return;
        if (!presented) {
          presented = true;
          onReady(true);
        }
        if (controls.autoRotate || dirty) schedule();
      }
    }

    function attachCanvas() {
      canvas = document.createElement("canvas");
      node.append(canvas);
      return canvas;
    }

    function startLocal() {
      const surface = attachCanvas();
      void import("./bull-scene").then(({ loadBullScene }) => loadBullScene(surface, modelUrl, signal, notify))
        .then(result => {
          if (signal.aborted) {
            result.dispose();
            return;
          }
          local = result;
          drawSurface = (pose) => {
            try {
              result.draw(pose);
            } catch {
              notify("failed");
            }
          };
          notify("ready");
        }, () => notify("failed"));
    }

    function start() {
      if (!("transferControlToOffscreen" in HTMLCanvasElement.prototype) || typeof Worker === "undefined") {
        startLocal();
        return;
      }
      try {
        const offscreen = attachCanvas().transferControlToOffscreen();
        const renderWorker = new Worker(new URL("./bull.worker.ts", import.meta.url), { type: "module", name: "dashboard-bull" });
        worker = renderWorker;
        renderWorker.onmessage = ({ data }: MessageEvent<BullRenderEvent>) => notify(data);
        renderWorker.onerror = () => notify("failed");
        renderWorker.onmessageerror = () => notify("failed");
        const startMessage: BullRenderMessage = { type: "start", canvas: offscreen, modelUrl };
        renderWorker.postMessage(startMessage, [offscreen]);
        drawSurface = (pose) => {
          const message: BullRenderMessage = { type: "draw", frame: pose };
          renderWorker.postMessage(message);
        };
      } catch {
        detachSurface();
        startLocal();
      }
    }

    function syncMotion() {
      controls.autoRotate = !motionDisabled();
      controls.enableDamping = controls.autoRotate;
      requestDraw();
    }
    function syncVisibility() {
      cancelAnimationFrame(frame);
      frame = lastFrame = 0;
      requestDraw();
    }
    function resizeSurface() {
      const { clientWidth: width, clientHeight: height } = node;
      if (!width || !height) return;
      const scale = node.getBoundingClientRect().width / width;
      size = { width, height, pixelRatio: Math.min(devicePixelRatio, 1.5) * scale };
      requestDraw();
    }

    controls.addEventListener("change", requestDraw);
    const unsubscribeMotion = subscribeMotion(syncMotion);
    syncMotion();
    document.addEventListener("visibilitychange", syncVisibility, { signal });
    window.addEventListener("resize", resizeSurface, { signal, passive: true });
    const resize = new ResizeObserver(resizeSurface);
    resize.observe(node);
    const intersection = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      syncVisibility();
    });
    intersection.observe(node);
    node.addEventListener("keydown", (event) => {
      if (!presented || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      yaw += event.key === "ArrowLeft" ? -.16 : .16;
      requestDraw();
    }, { signal });
    resizeSurface();
    start();

    return () => {
      lifetime.abort();
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      unsubscribeMotion();
      controls.removeEventListener("change", requestDraw);
      controls.dispose();
      detachSurface();
    };
  }, [onReady]);
  return <div className="bull-canvas" ref={host} tabIndex={0} role="group" aria-label="3D bull sculpture. Use the left and right arrow keys to rotate." />;
}
