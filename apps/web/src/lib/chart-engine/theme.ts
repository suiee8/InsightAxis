import type { ColorMode } from "./types";
import { colorWithAlpha, DESIGN_TOKENS } from "../design-tokens";

/**
 * Candle palettes share brand tokens; direction remains legible through body
 * fill, outline, wick, and the explicit palette legend.
 */
export interface Palette {
  up: string;
  down: string;
  upBorder: string;
  downBorder: string;
  upWick: string;
  downWick: string;
  volUp: string;
  volDown: string;
  histUp: string;
  histDown: string;
  line: string;
  accent: string;
  areaTop: string;
  /** Indicator lines that mean up/down (Supertrend, +DI/-DI). Visible on black, unlike candle bodies. */
  lineUp: string;
  lineDown: string;
}

export const PALETTES: Record<ColorMode, Palette> = {
  mono: {
    up: DESIGN_TOKENS.colors.brand.white,
    down: DESIGN_TOKENS.colors.brand.surfaceRaised,
    upBorder: DESIGN_TOKENS.colors.brand.white,
    downBorder: DESIGN_TOKENS.colors.brand.subtle,
    upWick: DESIGN_TOKENS.colors.brand.white,
    downWick: DESIGN_TOKENS.colors.brand.subtle,
    volUp: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.28),
    volDown: colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.28),
    histUp: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.55),
    histDown: colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.55),
    line: DESIGN_TOKENS.colors.brand.white,
    accent: DESIGN_TOKENS.colors.brand.accent,
    areaTop: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.16),
    lineUp: DESIGN_TOKENS.colors.brand.white,
    lineDown: DESIGN_TOKENS.colors.brand.subtle,
  },
  classic: {
    up: DESIGN_TOKENS.colors.semantic.up,
    down: DESIGN_TOKENS.colors.semantic.down,
    upBorder: DESIGN_TOKENS.colors.semantic.up,
    downBorder: DESIGN_TOKENS.colors.semantic.down,
    upWick: DESIGN_TOKENS.colors.semantic.up,
    downWick: DESIGN_TOKENS.colors.semantic.down,
    volUp: colorWithAlpha(DESIGN_TOKENS.colors.semantic.up, 0.4),
    volDown: colorWithAlpha(DESIGN_TOKENS.colors.semantic.down, 0.4),
    histUp: colorWithAlpha(DESIGN_TOKENS.colors.semantic.up, 0.7),
    histDown: colorWithAlpha(DESIGN_TOKENS.colors.semantic.down, 0.7),
    line: DESIGN_TOKENS.colors.brand.white,
    accent: DESIGN_TOKENS.colors.brand.accent,
    areaTop: colorWithAlpha(DESIGN_TOKENS.colors.semantic.up, 0.18),
    lineUp: DESIGN_TOKENS.colors.semantic.up,
    lineDown: DESIGN_TOKENS.colors.semantic.down,
  },
  brand: {
    up: DESIGN_TOKENS.colors.brand.white,
    down: DESIGN_TOKENS.colors.brand.accent,
    upBorder: DESIGN_TOKENS.colors.brand.white,
    downBorder: DESIGN_TOKENS.colors.brand.accent,
    upWick: DESIGN_TOKENS.colors.brand.white,
    downWick: DESIGN_TOKENS.colors.brand.accent,
    volUp: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.28),
    volDown: colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.4),
    histUp: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.55),
    histDown: colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.7),
    line: DESIGN_TOKENS.colors.brand.white,
    accent: DESIGN_TOKENS.colors.brand.accent,
    areaTop: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.16),
    lineUp: DESIGN_TOKENS.colors.brand.white,
    lineDown: DESIGN_TOKENS.colors.brand.accent,
  },
};

export const PALETTE_LEGENDS: Record<ColorMode, string> = {
  mono: "Up candles are white; down candles are graphite.",
  classic: "Up candles are green; down candles are red.",
  brand: "Up candles are white; down candles are canary gold.",
};

export const CHART_CHROME = {
  background: DESIGN_TOKENS.colors.brand.canvas,
  text: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.66),
  grid: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.045),
  border: DESIGN_TOKENS.colors.brand.border,
  crosshair: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.38),
  crosshairLabel: DESIGN_TOKENS.colors.brand.surfaceRaised,
  guide: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.22),
  font: "'SFMono-Regular', Consolas, 'Liberation Mono', monospace",
};

/** Colors for drawings. Meaning is also carried by text labels, never by color alone. */
export interface DrawingPalette {
  ink: string;
  muted: string;
  accent: string;
  up: string;
  down: string;
  fill: string;
  fillUp: string;
  fillDown: string;
  labelBg: string;
  labelText: string;
}

export const DRAWING_PALETTES: Record<ColorMode, DrawingPalette> = {
  mono: {
    ink: DESIGN_TOKENS.colors.brand.white,
    muted: colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.55),
    accent: DESIGN_TOKENS.colors.brand.accent,
    up: DESIGN_TOKENS.colors.brand.white,
    down: DESIGN_TOKENS.colors.brand.subtle,
    fill: colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.08),
    fillUp: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.14),
    fillDown: colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.14),
    labelBg: colorWithAlpha(DESIGN_TOKENS.colors.brand.canvas, 0.78),
    labelText: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.88),
  },
  classic: {
    ink: DESIGN_TOKENS.colors.brand.white,
    muted: colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.55),
    accent: DESIGN_TOKENS.colors.brand.accent,
    up: DESIGN_TOKENS.colors.semantic.up,
    down: DESIGN_TOKENS.colors.semantic.down,
    fill: colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.08),
    fillUp: colorWithAlpha(DESIGN_TOKENS.colors.semantic.up, 0.16),
    fillDown: colorWithAlpha(DESIGN_TOKENS.colors.semantic.down, 0.16),
    labelBg: colorWithAlpha(DESIGN_TOKENS.colors.brand.canvas, 0.78),
    labelText: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.88),
  },
  brand: {
    ink: DESIGN_TOKENS.colors.brand.white,
    muted: colorWithAlpha(DESIGN_TOKENS.colors.brand.subtle, 0.55),
    accent: DESIGN_TOKENS.colors.brand.accent,
    up: DESIGN_TOKENS.colors.brand.white,
    down: DESIGN_TOKENS.colors.brand.accent,
    fill: colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.08),
    fillUp: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.14),
    fillDown: colorWithAlpha(DESIGN_TOKENS.colors.brand.accent, 0.16),
    labelBg: colorWithAlpha(DESIGN_TOKENS.colors.brand.canvas, 0.78),
    labelText: colorWithAlpha(DESIGN_TOKENS.colors.brand.white, 0.88),
  },
};