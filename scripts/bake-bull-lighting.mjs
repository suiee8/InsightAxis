// Rebuild the dashboard's prefiltered HDR lighting from the installed Three.js studio.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";

const threeRoot = resolve("node_modules/three");
const browser = await chromium.launch({ channel: process.env.IA_BROWSER ?? "msedge", args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage();
  await page.route("http://bull-bake.local/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") {
      await route.fulfill({contentType:"text/html", body:'<script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>'});
    } else {
      const file = resolve(threeRoot, pathname.slice(1));
      assert.ok(file.startsWith(threeRoot + sep));
      await route.fulfill({contentType:"application/javascript", body:await readFile(file)});
    }
  });
  await page.goto("http://bull-bake.local/");
  const result = await page.evaluate(async () => {
    const { WebGLRenderer, PMREMGenerator, DataUtils } = await import("/build/three.module.js");
    const { RoomEnvironment } = await import("/examples/jsm/environments/RoomEnvironment.js");
    const renderer = new WebGLRenderer();
    const studio = new RoomEnvironment();
    const lighting = new PMREMGenerator(renderer);
    const target = lighting.fromScene(studio, .08, .1, 100, { size: 256 });
    const gl = renderer.getContext();
    const texture = renderer.properties.get(target.texture).__webglTexture;
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const sourceWidths = target.texture.mipmaps.map(({ width }) => width);
    const reduction = 4;
    const widths = sourceWidths.map(width => width / reduction);
    const data = [];
    let max = 0;
    for (const face of [1, 0, 2, 3, 4, 5]) {
      for (const [level, width] of widths.entries()) {
        const sourceWidth = sourceWidths[level];
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, texture, level);
        const pixels = new Float32Array(sourceWidth * sourceWidth * 4);
        gl.readPixels(0, 0, sourceWidth, sourceWidth, gl.RGBA, gl.FLOAT, pixels);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('Studio light read failed');
        // Three flips the X axis for imported cubemaps. Reverse that before saving.
        for (let y = 0; y < width; y++) {
          for (let x = width - 1; x >= 0; x--) {
            for (let channel = 0; channel < 4; channel++) {
              let sum = 0;
              for (let dy = 0; dy < reduction; dy++) {
                for (let dx = 0; dx < reduction; dx++) {
                  const pixel = (y * reduction + dy) * sourceWidth + x * reduction + dx;
                  sum += pixels[pixel * 4 + channel];
                }
              }
              const value = sum / (reduction * reduction);
              max = Math.max(max, value);
              data.push(DataUtils.toHalfFloat(value));
            }
          }
        }
      }
    }
    return { widths, colorSpace:target.texture.colorSpace, max, data };
  });
  assert.deepEqual(result.widths, [64, 32, 16, 8, 4, 2]);
  assert.equal(result.colorSpace, "srgb-linear");
  assert.ok(result.max > 1, "Expected HDR studio lighting");
  const bytes = gzipSync(Buffer.from(Uint16Array.from(result.data).buffer), { level: 9 });
  console.log(`Baked ${result.widths.join('/')} ${result.colorSpace}, peak ${result.max}, ${bytes.length} compressed bytes`);
  await writeFile("apps/web/public/atlas-studio.rgba16.gz", bytes);
} finally {
  await browser.close();
}
