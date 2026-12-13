import { describe, expect, it } from "vitest";
import { colorWithAlpha, CONTRAST_PAIRS, contrastRatio, DESIGN_TOKENS, LIGHT_THEME_TOKENS } from "./design-tokens";
import { CHART_CHROME, DRAWING_PALETTES, PALETTES, PALETTE_LEGENDS } from "./chart-engine/theme";

it("sets zone opacity even when an overlay palette already has alpha", () => {
  const muted = colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.55);
  expect(colorWithAlpha(muted, 0.14)).toBe(colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.14));
  expect(() => colorWithAlpha("invalid", 0.14)).toThrow();
});

const darkRoles = { ...DESIGN_TOKENS.colors.brand, ...DESIGN_TOKENS.colors.semantic };
const lightPairs = [
  ...(["white", "muted", "subtle", "accentText", "up", "down", "warning", "info"] as const)
    .flatMap((foreground) => (["canvas", "surface", "surfaceRaised"] as const)
      .map((background) => ({ foreground, background, level: "text" as const }))),
  { foreground: "canvas", background: "white", level: "text" as const },
  { foreground: "canvas", background: "accent", level: "text" as const },
  { foreground: "accent", background: "canvas", level: "ui" as const },
] as const;

const visionMatrices = {
  protanopia: [
    [0.567, 0.433, 0],
    [0.558, 0.442, 0],
    [0, 0.242, 0.758],
  ],
  deuteranopia: [
    [0.625, 0.375, 0],
    [0.7, 0.3, 0],
    [0, 0.3, 0.7],
  ],
  tritanopia: [
    [0.95, 0.05, 0],
    [0, 0.433, 0.567],
    [0, 0.475, 0.525],
  ],
  achromatopsia: [
    [0.2126, 0.7152, 0.0722],
    [0.2126, 0.7152, 0.0722],
    [0.2126, 0.7152, 0.0722],
  ],
} as const;

function simulateVision(color: string, matrix: readonly (readonly number[])[]) {
  const value = Number.parseInt(color.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  return `#${matrix.map((row) => Math.round(Math.min(255, row.reduce((sum, weight, index) => sum + weight * channels[index]!, 0))).toString(16).padStart(2, "0")).join("")}`;
}

function compositeColor(foreground: string, background: string, opacity: number) {
  const foregroundValue = Number.parseInt(foreground.slice(1), 16);
  const backgroundValue = Number.parseInt(background.slice(1), 16);
  const channels = [16, 8, 0].map((shift) => {
    const top = (foregroundValue >> shift) & 255;
    const base = (backgroundValue >> shift) & 255;
    return Math.round(top * opacity + base * (1 - opacity));
  });
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

describe("design token contrast", () => {
  it("keeps every supported dark-theme text and interactive combination WCAG AA", () => {
    for (const pair of CONTRAST_PAIRS) {
      const minimum = pair.level === "text" ? 4.5 : 3;
      expect(
        contrastRatio(darkRoles[pair.foreground], darkRoles[pair.background]),
        `${pair.foreground} on ${pair.background}`,
      ).toBeGreaterThanOrEqual(minimum);
    }
  });

  it("keeps the unshipped light-theme token combinations WCAG AA", () => {
    for (const pair of lightPairs) {
      const minimum = pair.level === "text" ? 4.5 : 3;
      expect(
        contrastRatio(LIGHT_THEME_TOKENS[pair.foreground], LIGHT_THEME_TOKENS[pair.background]),
        `${pair.foreground} on light ${pair.background}`,
      ).toBeGreaterThanOrEqual(minimum);
    }
  });

  it("keeps bright hero glow backgrounds readable for primary and accent text", () => {
    const { canvas, white, accent, accentText } = DESIGN_TOKENS.colors.brand;
    const glowBackground = compositeColor(accent, canvas, 0.44);
    expect(contrastRatio(white, glowBackground)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(accentText, glowBackground)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the CSS token formulas and Tailwind mappings aligned with exported tokens", async () => {
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    const [css, globalCss] = await Promise.all([
      readFile(fileURLToPath(new URL("../app/design-tokens.css", import.meta.url)), "utf8"),
      readFile(fileURLToPath(new URL("../app/globals.css", import.meta.url)), "utf8"),
    ]);
    const { brand, semantic } = DESIGN_TOKENS.colors;
    const declarations = [
      `--canvas: ${brand.canvas};`,
      `--brand-white: ${brand.white};`,
      `--accent: ${brand.accent};`,
      `--accent-text: ${brand.accentText};`,
      "--surface: color-mix(in srgb, var(--canvas) 94%, var(--brand-white) 6%);",
      "--surface-raised: color-mix(in srgb, var(--canvas) 90%, var(--brand-white) 10%);",
      "--border-soft: color-mix(in srgb, var(--brand-white) 8%, transparent);",
      "--line: color-mix(in srgb, var(--brand-white) 14%, transparent);",
      `--up: ${semantic.up};`,
      `--down: ${semantic.down};`,
      `--warning: ${semantic.warning};`,
      "--info: var(--accent);",
    ];
    for (const declaration of declarations) expect(css).toContain(declaration);
    expect(DESIGN_TOKENS.colors.brand.accent).toBe(DESIGN_TOKENS.colors.semantic.info);
    for (const name of Object.keys(DESIGN_TOKENS.spacing)) {
      expect(globalCss).toContain(`--spacing-${name}: var(--space-${name});`);
    }
    expect(globalCss).toContain("@theme inline {");
  });

  it("keeps chart outlines, wicks, and trend lines distinguishable in all three palettes", () => {
    for (const mode of Object.keys(PALETTES) as (keyof typeof PALETTES)[]) {
      const palette = PALETTES[mode];
      for (const role of ["upBorder", "downBorder", "upWick", "downWick", "lineUp", "lineDown"] as const) {
        expect(contrastRatio(palette[role], CHART_CHROME.background), `${mode} ${role}`).toBeGreaterThanOrEqual(3);
      }
      for (const simulation of Object.entries(visionMatrices)) {
        const [name, matrix] = simulation;
        for (const role of ["upBorder", "downBorder", "upWick", "downWick"] as const) {
          expect(
            contrastRatio(simulateVision(palette[role], matrix), simulateVision(CHART_CHROME.background, matrix)),
            `${mode} ${role} under ${name}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      expect(DRAWING_PALETTES[mode].up).not.toBe(DRAWING_PALETTES[mode].down);
      expect(PALETTE_LEGENDS[mode]).toContain("Up candles");
      expect(PALETTE_LEGENDS[mode]).toContain("down candles");
    }
  });
});
