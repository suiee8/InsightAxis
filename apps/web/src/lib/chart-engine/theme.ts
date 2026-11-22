import type { ColorMode } from "./types";

/**
 * Candle palettes. "mono" is the default and the one intentional deviation from
 * the strictly monochrome template: luminous white up, graphite down, with one
 * cool accent (#a9c8f5) for overlays. "classic" is the familiar green/red.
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
    up: "#f1f5fb",
    down: "#3a3f47",
    upBorder: "#f1f5fb",
    downBorder: "#8d95a2",
    upWick: "#dfe6f0",
    downWick: "#8d95a2",
    volUp: "rgba(241, 245, 251, 0.28)",
    volDown: "rgba(141, 149, 162, 0.28)",
    histUp: "rgba(241, 245, 251, 0.55)",
    histDown: "rgba(141, 149, 162, 0.55)",
    line: "#e9eef6",
    accent: "#a9c8f5",
    areaTop: "rgba(233, 238, 246, 0.16)",
    lineUp: "#e9eef6",
    lineDown: "#8d95a2",
  },
  classic: {
    up: "#26a69a",
    down: "#ef5350",
    upBorder: "#26a69a",
    downBorder: "#ef5350",
    upWick: "#26a69a",
    downWick: "#ef5350",
    volUp: "rgba(38, 166, 154, 0.4)",
    volDown: "rgba(239, 83, 80, 0.4)",
    histUp: "rgba(38, 166, 154, 0.7)",
    histDown: "rgba(239, 83, 80, 0.7)",
    line: "#e9eef6",
    accent: "#a9c8f5",
    areaTop: "rgba(38, 166, 154, 0.18)",
    lineUp: "#26a69a",
    lineDown: "#ef5350",
  },
};

export const CHART_CHROME = {
  background: "#000000",
  text: "rgba(255, 255, 255, 0.66)",
  grid: "rgba(255, 255, 255, 0.045)",
  border: "rgba(255, 255, 255, 0.13)",
  crosshair: "rgba(255, 255, 255, 0.38)",
  crosshairLabel: "#1b1e23",
  guide: "rgba(255, 255, 255, 0.22)",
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
    ink: "#e9eef6",
    muted: "rgba(233, 238, 246, 0.55)",
    accent: "#a9c8f5",
    up: "#a9c8f5",
    down: "#d9a6a6",
    fill: "rgba(169, 200, 245, 0.08)",
    fillUp: "rgba(169, 200, 245, 0.14)",
    fillDown: "rgba(217, 166, 166, 0.14)",
    labelBg: "rgba(0, 0, 0, 0.78)",
    labelText: "rgba(255, 255, 255, 0.88)",
  },
  classic: {
    ink: "#e9eef6",
    muted: "rgba(233, 238, 246, 0.55)",
    accent: "#a9c8f5",
    up: "#26a69a",
    down: "#ef5350",
    fill: "rgba(169, 200, 245, 0.08)",
    fillUp: "rgba(38, 166, 154, 0.16)",
    fillDown: "rgba(239, 83, 80, 0.16)",
    labelBg: "rgba(0, 0, 0, 0.78)",
    labelText: "rgba(255, 255, 255, 0.88)",
  },
};