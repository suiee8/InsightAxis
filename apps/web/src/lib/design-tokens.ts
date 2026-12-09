const CANVAS = "#05060A";
const BRAND_WHITE = "#F4F6FA";
const CANARY_GOLD = "#FFD447";

function mixHex(background: string, foreground: string, foregroundWeight: number) {
  const backgroundValue = Number.parseInt(background.slice(1), 16);
  const foregroundValue = Number.parseInt(foreground.slice(1), 16);
  const channels = [16, 8, 0].map((shift) => {
    const base = (backgroundValue >> shift) & 255;
    const top = (foregroundValue >> shift) & 255;
    return Math.round(base * (1 - foregroundWeight) + top * foregroundWeight);
  });
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function colorWithAlpha(color: string, alpha: number) {
  const match = color.match(/^#([0-9a-f]{6})$/i);
  if (!match) throw new Error(`Unsupported design token color: ${color}`);
  const value = Number.parseInt(match[1]!, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export const DESIGN_TOKENS = {
  colors: {
    brand: {
      canvas: CANVAS,
      white: BRAND_WHITE,
      accent: CANARY_GOLD,
      accentText: "#FFE477",
      surface: mixHex(CANVAS, BRAND_WHITE, 0.06),
      surfaceRaised: mixHex(CANVAS, BRAND_WHITE, 0.1),
      borderSoft: colorWithAlpha(BRAND_WHITE, 0.08),
      border: colorWithAlpha(BRAND_WHITE, 0.14),
      muted: mixHex(CANVAS, BRAND_WHITE, 0.7),
      subtle: mixHex(CANVAS, BRAND_WHITE, 0.58),
      hover: colorWithAlpha(BRAND_WHITE, 0.07),
      goldGlow: colorWithAlpha(CANARY_GOLD, 0.22),
      goldGlowStrong: colorWithAlpha(CANARY_GOLD, 0.44),
    },
    semantic: {
      up: "#2EBD85",
      down: "#F6465D",
      warning: "#F5B544",
      info: CANARY_GOLD,
    },
  },
  spacing: {
    1: "4px",
    2: "8px",
    3: "12px",
    4: "16px",
    5: "20px",
    6: "24px",
    8: "32px",
    10: "40px",
    12: "48px",
    16: "64px",
  },
  radius: {
    control: "7px",
    panel: "12px",
    large: "18px",
    pill: "999px",
  },
  shadow: {
    panel: "0 16px 48px rgba(0, 0, 0, 0.38)",
    dialog: "0 24px 72px rgba(0, 0, 0, 0.58)",
  },
  glow: {
    card: `0 0 0 1px ${colorWithAlpha(CANARY_GOLD, 0.34)}, 0 0 24px ${colorWithAlpha(CANARY_GOLD, 0.2)}, 0 0 52px ${colorWithAlpha(CANARY_GOLD, 0.22)}`,
    focus: `0 0 0 2px ${CANVAS}, 0 0 0 4px ${CANARY_GOLD}, 0 0 18px ${colorWithAlpha(CANARY_GOLD, 0.44)}`,
  },
  type: {
    sans: "Arial, Helvetica, sans-serif",
    serif: "Georgia, serif",
    mono: "ui-monospace, SFMono-Regular, Consolas, monospace",
    xs: "0.75rem",
    sm: "0.875rem",
    base: "1rem",
    lg: "1.125rem",
    xl: "1.25rem",
    display: "clamp(2rem, 5vw, 4.3rem)",
  },
  motion: {
    fast: "120ms",
    normal: "200ms",
    slow: "320ms",
    standard: "cubic-bezier(0.2, 0.7, 0.2, 1)",
    entrance: "cubic-bezier(0.16, 1, 0.3, 1)",
  },
} as const;

export const LIGHT_THEME_TOKENS = {
  canvas: "#F4F6FA",
  white: "#05060A",
  accent: "#765600",
  accentText: "#624800",
  surface: "#FFFFFF",
  surfaceRaised: "#EDF0F6",
  muted: "#41495A",
  subtle: "#515B70",
  up: "#146C50",
  down: "#B6293D",
  warning: "#875500",
  info: "#624800",
} as const;

type Color = readonly [red: number, green: number, blue: number, alpha: number];

function parseColor(value: string): Color {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const number = Number.parseInt(hex[1]!, 16);
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255, 1];
  }
  const rgba = value.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/i);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  throw new Error(`Unsupported design token color: ${value}`);
}

function composite(color: Color, background: readonly number[]) {
  return color.slice(0, 3).map((channel, index) => channel * color[3] + background[index]! * (1 - color[3]));
}

function luminance(channels: readonly number[]) {
  const linear = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
}

export function contrastRatio(foreground: string, background: string) {
  const backgroundColor = parseColor(background);
  const backgroundRgb = composite(backgroundColor, [0, 0, 0]);
  const foregroundRgb = composite(parseColor(foreground), backgroundRgb);
  const high = Math.max(luminance(foregroundRgb), luminance(backgroundRgb));
  const low = Math.min(luminance(foregroundRgb), luminance(backgroundRgb));
  return (high + 0.05) / (low + 0.05);
}

const darkRoles = {
  ...DESIGN_TOKENS.colors.brand,
  ...DESIGN_TOKENS.colors.semantic,
};

export const CONTRAST_PAIRS = [
  ...(["white", "muted", "subtle", "accentText", "up", "down", "warning", "info"] as const)
    .flatMap((foreground) => (["canvas", "surface", "surfaceRaised"] as const)
      .map((background) => ({ foreground, background, level: "text" as const }))),
  { foreground: "canvas", background: "white", level: "text" },
  { foreground: "canvas", background: "accent", level: "text" },
  { foreground: "accent", background: "canvas", level: "ui" },
  { foreground: "accent", background: "surface", level: "ui" },
  { foreground: "accentText", background: "canvas", level: "text" },
  { foreground: "accentText", background: "surface", level: "text" },
] as const;

export type DesignColorRole = keyof typeof darkRoles;

export function tokenColor(role: DesignColorRole) {
  return darkRoles[role];
}
