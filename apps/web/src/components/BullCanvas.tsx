"use client";

import { motionDisabled, subscribeMotion } from "@/lib/motion";

import { useEffect, useRef } from "react";
import {
  ACESFilmicToneMapping, Box3, Color, DirectionalLight, HemisphereLight,
  Group, OrthographicCamera, PMREMGenerator, Scene, Vector3, WebGLRenderer, type Object3D, type Mesh,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

function disposeModel(model: Object3D) {
  model.traverse((child) => {
    const mesh = child as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
  });
}

export default function BullCanvas({ onReady }: { onReady(ready: boolean): void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onReady(false);
      return;
    }
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    const scene = new Scene();
    const studio = new RoomEnvironment();
    const lighting = new PMREMGenerator(renderer);
    const reflections = lighting.fromScene(studio, 0.08, 0.1, 100, { size: 64 });
    scene.environment = reflections.texture;
    scene.environmentIntensity = 0.46;
    studio.dispose();
    lighting.dispose();
    const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 50);
    camera.position.set(6.15, 1.34, 5.34);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.enableDamping = true;

    controls.autoRotateSpeed = 0.65;
    controls.minPolarAngle = Math.PI * 0.30;
    controls.maxPolarAngle = Math.PI * 0.60;
    controls.update();
    scene.add(new HemisphereLight(0xffffff, 0x444444, 2.0));
    for (const [x, y, z, intensity] of [[2, 5, 5, 3.6], [-5, 4, -4, 5.1], [4, 2, -3, 2.1]] as const) {
      const light = new DirectionalLight(new Color(0xffffff), intensity);
      light.position.set(x, y, z);
      scene.add(light);
    }

    let disposed = false;
    let visible = true;
    let contextLost = false;
    let rendered = false;
    let model: Object3D | undefined;
    let orbitRadius = 2.1;
    let halfHeight = 1.7;
    let frame = 0;
    let lastFrame = 0;
    function requestDraw() {
      if (!frame && !disposed && !contextLost && model && visible && !document.hidden) frame = requestAnimationFrame(draw);
    }
    function draw(now: number) {
      frame = 0;
      if (disposed || contextLost || !model || !visible || document.hidden) return;
      if (lastFrame && now - lastFrame < 1000 / 30 - 1 && controls.autoRotate) {
        requestDraw();
        return;
      }
      controls.update(lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0);
      lastFrame = now;
      renderer.render(scene, camera);
      if (!rendered) {
        rendered = true;
        onReady(true);
      }
      if (controls.autoRotate) requestDraw();
    }
    function syncMotion() {
      controls.autoRotate = !motionDisabled();
      controls.enableDamping = !motionDisabled();
      requestDraw();
    }
    function syncVisibility() {
      cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
      requestDraw();
    }
    syncMotion();
    controls.addEventListener("change", requestDraw);
    const unsubscribeMotion = subscribeMotion(syncMotion);
    document.addEventListener("visibilitychange", syncVisibility);
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = node;
      if (!width || !height) return;
      const aspect = width / height;
      const half = Math.max(halfHeight, orbitRadius / aspect);
      camera.left = -half * aspect;
      camera.right = half * aspect;
      camera.top = half;
      camera.bottom = -half;
      camera.updateProjectionMatrix();
      const displayedScale = node.getBoundingClientRect().width / width;
      renderer.setDrawingBufferSize(width, height, Math.min(devicePixelRatio, 1.5) * displayedScale);
      requestDraw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    const visibility = new IntersectionObserver(([entry]) => { visible = Boolean(entry?.isIntersecting); syncVisibility(); });
    visibility.observe(node);
    const rotate = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (!model) return;
      event.preventDefault();
      model.rotation.y += event.key === "ArrowLeft" ? -0.16 : 0.16;
      requestDraw();
    };
    node.addEventListener("keydown", rotate);
    const lost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      rendered = false;
      onReady(false);
      syncVisibility();
    };
    const restored = () => {
      contextLost = false;
      if (model) resize();
    };
    renderer.domElement.addEventListener("webglcontextlost", lost);
    renderer.domElement.addEventListener("webglcontextrestored", restored);
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load("/atlas-bull.glb", ({ scene: sculpture }) => {
      if (disposed) {
        disposeModel(sculpture);
        return;
      }
      const bounds = new Box3().setFromObject(sculpture);
      const size = bounds.getSize(new Vector3());
      orbitRadius = Math.hypot(size.x, size.z) * 0.54;
      halfHeight = size.y * 0.64;
      sculpture.position.sub(bounds.getCenter(new Vector3()));
      const pivot = new Group();
      pivot.add(sculpture);
      model = pivot;
      scene.add(model);
      node.append(renderer.domElement);
      resize();
    }, undefined, () => { if (!disposed) onReady(false); });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      visibility.disconnect();
      node.removeEventListener("keydown", rotate);
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      renderer.domElement.removeEventListener("webglcontextrestored", restored);
      unsubscribeMotion();
      document.removeEventListener("visibilitychange", syncVisibility);
      controls.removeEventListener("change", requestDraw);
      controls.dispose();
      if (model) disposeModel(model);
      reflections.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [onReady]);
  return <div className="bull-canvas" ref={host} tabIndex={0} role="group" aria-label="3D bull sculpture. Use the left and right arrow keys to rotate." />;
}
