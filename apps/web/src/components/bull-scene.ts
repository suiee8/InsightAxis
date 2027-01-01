import {
  ACESFilmicToneMapping, Box3, CompressedCubeTexture, DirectionalLight, Group, HalfFloatType,
  HemisphereLight, LinearSRGBColorSpace, OrthographicCamera, RGBAFormat, Scene, Vector3, WebGLRenderer,
  type Mesh, type Object3D, type Texture,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

export interface BullFrame {
  width: number;
  height: number;
  pixelRatio: number;
  eye: [number, number, number];
  yaw: number;
}

export type BullRenderEvent = "ready" | "lost" | "painted" | "failed";

export type BullRenderMessage = { type: "start"; canvas: OffscreenCanvas }
  | { type: "draw"; frame: BullFrame };

const studioMipWidths = [64, 32, 16, 8, 4, 2];
const studioChannels = 6 * 4 * studioMipWidths.reduce((sum, width) => sum + width * width, 0);

async function loadStudioMap(modelUrl: string, signal: AbortSignal) {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const response = await fetch(new URL("atlas-studio.rgba16.gz", modelUrl), { signal });
    if (!response.ok || !response.body) return null;
    const decompressed = response.body.pipeThrough(new DecompressionStream("gzip"));
    const bytes = await new Response(decompressed).arrayBuffer();
    if (bytes.byteLength !== studioChannels * Uint16Array.BYTES_PER_ELEMENT) return null;
    const samples = new Uint16Array(bytes);
    let offset = 0;
    // This face-major cubemap includes the roughness mips used by Three's standard materials.
    const faces = Array.from({ length: 6 }, () => ({
      width: studioMipWidths[0]!, height: studioMipWidths[0]!,
      mipmaps: studioMipWidths.map(width => {
        const end = offset + width * width * 4;
        const data = samples.subarray(offset, end);
        offset = end;
        return { width, height: width, data };
      }),
    }));
    const texture: Texture = new CompressedCubeTexture(faces);
    texture.format = RGBAFormat;
    texture.type = HalfFloatType;
    texture.colorSpace = LinearSRGBColorSpace;
    texture.isPMREMTexture = true;
    texture.needsUpdate = true;
    return texture;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

function disposeModel(model: Object3D) {
  const materials = new Set<import("three").Material>();
  model.traverse((child) => {
    const mesh = child as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
  });
  for (const material of materials) material.dispose();
}

export async function loadBullScene(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  signal: AbortSignal,
  notify: (event: BullRenderEvent) => void,
) {
  const modelUrl = new URL("/atlas-bull.glb", globalThis.location.origin).href;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const sculptureRequest = fetch(modelUrl, { signal }).then(async response => {
    if (!response.ok) throw new Error(`Bull model request failed (${response.status})`);
    return (await loader.parseAsync(await response.arrayBuffer(), new URL(".", modelUrl).href)).scene;
  });
  const [sculpture, reflections] = await Promise.all([sculptureRequest, loadStudioMap(modelUrl, signal)]);
  if (signal.aborted) {
    disposeModel(sculpture);
    reflections?.dispose();
    signal.throwIfAborted();
  }

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch (error) {
    disposeModel(sculpture);
    reflections?.dispose();
    throw error;
  }

  renderer.toneMapping = ACESFilmicToneMapping;
  const scene = new Scene();
  scene.environment = reflections;
  scene.environmentIntensity = .46;
  scene.add(new HemisphereLight(0xffffff, 0x444444, 2));
  for (const [x, y, z, intensity] of [[2, 5, 5, 3.6], [-5, 4, -4, 5.1], [4, 2, -3, 2.1]] as const) {
    const light = new DirectionalLight(0xffffff, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const bounds = new Box3().setFromObject(sculpture);
  const size = bounds.getSize(new Vector3());
  const orbitRadius = Math.hypot(size.x, size.z) * .54;
  const halfHeight = size.y * .64;
  sculpture.position.sub(bounds.getCenter(new Vector3()));
  const model = new Group();
  model.add(sculpture);
  scene.add(model);
  const camera = new OrthographicCamera(-2, 2, 2, -2, .1, 50);

  let contextLost = false;
  let width = 0, height = 0, pixelRatio = 0;
  const lost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    notify("lost");
  };
  const restored = () => {
    contextLost = false;
    width = 0;
    notify("ready");
  };
  const rendering = {
    draw(frame: BullFrame) {
      if (contextLost || renderer.getContext().isContextLost()) return;
      if (frame.width !== width || frame.height !== height || frame.pixelRatio !== pixelRatio) {
        ({ width, height, pixelRatio } = frame);
        const aspect = width / height;
        const half = Math.max(halfHeight, orbitRadius / aspect);
        camera.left = -half * aspect;
        camera.right = half * aspect;
        camera.top = half;
        camera.bottom = -half;
        camera.updateProjectionMatrix();
        renderer.setDrawingBufferSize(width, height, pixelRatio);
      }
      camera.position.fromArray(frame.eye);
      camera.lookAt(0, 0, 0);
      model.rotation.y = frame.yaw;
      renderer.render(scene, camera);
      notify("painted");
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      disposeModel(model);
      reflections?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
  try {
    await renderer.compileAsync(scene, camera);
    signal.throwIfAborted();
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return rendering;
  } catch (error) {
    rendering.dispose();
    throw error;
  }
}
