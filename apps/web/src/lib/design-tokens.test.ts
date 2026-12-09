import { describe, expect, it } from "vitest";
import { CONTRAST_PAIRS, contrastRatio, DESIGN_TOKENS, LIGHT_THEME_TOKENS } from "./design-tokens";

const darkRoles = { ...DESIGN_TOKENS.colors.brand, ...DESIGN_TOKENS.colors.semantic };
const lightPairs = [
  ...(["white", "muted", "subtle", "accentText", "up", "down", "warning", "info"] as const)
    .flatMap((foreground) => (["canvas", "surface", "surfaceRaised"] as const)
      .map((background) => ({ foreground, background, level: "text" as const }))),
  { foreground: "canvas", background: "white", level: "text" as const },
  { foreground: "canvas", background: "accent", level: "text" as const },
  { foreground: "accent", background: "canvas", level: "ui" as const },
] as const;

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

  it("keeps the CSS token formulas and Tailwind mappings aligned with exported tokens", async () => {
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    const css = await readFile(fileURLToPath(new URL("../app/design-tokens.css", import.meta.url)), "utf8");
    const declarations = [
      "--canvas: #05060A;",
      "--brand-white: #F4F6FA;",
      "--accent: #FFD447;",
      "--accent-text: #FFE477;",
      "--surface: color-mix(in srgb, var(--canvas) 94%, var(--brand-white) 6%);",
      "--surface-raised: color-mix(in srgb, var(--canvas) 90%, var(--brand-white) 10%);",
      "--border-soft: color-mix(in srgb, var(--brand-white) 8%, transparent);",
      "--line: color-mix(in srgb, var(--brand-white) 14%, transparent);",
      "--up: #2EBD85;",
      "--down: #F6465D;",
      "--warning: #F5B544;",
      "--info: var(--accent);",
    ];
    for (const declaration of declarations) expect(css).toContain(declaration);
    expect(DESIGN_TOKENS.colors.brand.accent).toBe(DESIGN_TOKENS.colors.semantic.info);
    for (const name of Object.keys(DESIGN_TOKENS.spacing)) {
      expect(css).toContain(`--spacing-${name}: var(--space-${name});`);
    }
  });
});
