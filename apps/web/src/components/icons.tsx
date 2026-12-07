// InsightAxis instrument and workspace glyphs on a 24-pixel grid.
const PATHS = {
  wave: "M2.5 13.5c3-4 4-4 6.5 0s4 4 6.5 0 3.5-4 6-1.5",
  still: "M9 6v12m6-12v12",
  grid: "M4 4h16v16H4zm8 0v16M4 12h16",
  atlas: "M4 18 10 4l10 5-2 11zm6-14 4 10 4 6M4 18l10-4 6-5",
  star: "M12 2c.9 6 3 8.5 9.5 10-6.5 1.5-8.6 4-9.5 10-.9-6-3-8.5-9.5-10C9 10.5 11.1 8 12 2z",
  bookmark: "M5.5 5h13v15l-6.5-4-6.5 4z M9 8.5h6",
  rotate: "M3.5 10a9 4 0 1 1 4.8 4.8M3.5 4.5V10H9m3 6v4",
  download: "M11.5 3v11m-4-4 4 4 4-4M5 17l1 3h12l1-3",
  cube: "m4 8 8-5 8 5v9l-8 4-8-4zm0 0 8 5 8-5m-8 5v8",
  plus: "M12 6v12m-6-6h12",
  minus: "M6 12h12",
  reset: "M6 6a8.5 8.5 0 1 1-1.5 10M5 3v5.5h5.5",
  list: "M7 6h13M7 12h13M7 18h13M4 6v.1M4 12v.1M4 18v.1",
  wire: "m4 9 9-6 7 8-7 9-9-3zm0 0 9 11V3m-9 14 16-6",
  back: "M20 12H5m5-5-5 5 5 5",
  pulse: "M2 12h4l2-5 4 10 3-7 2 2h5",
  cursor: "M5.5 3.5 18 11l-6 1.6L9 19z",
  trend: "M5.5 18.5 18.5 5.5 M3.5 18.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M16.5 5.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  ray: "M5 18 21 7 M3.2 18a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0 M16.5 7h4.5v4.5",
  hray: "M3.2 12a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0 M6.8 12H21",
  hline: "M3 12h4 M10 12h4 M17 12h4",
  vline: "M12 3v4 M12 10v4 M12 17v4",
  channel: "M3 14 17 4.5 M7 21 21 11.5 M3 14l4 7",
  fib: "M3 4.5h18 M3 9h18 M3 15h18 M3 19.5h18 M6 19.5 18 4.5",
  fibext: "M3 5h18 M3 10h18 M3 19h18 M4 15l4-6 4 3",
  rect: "M4 6.5h16v11H4z",
  measure: "M3 17 17 3l4 4L7 21z M7 13l2 2 M10 10l2 2 M13 7l2 2",
  text: "M5 6V4.5h14V6 M12 4.5V20 M9 20h6",
  position: "M4 4h16v8H4z M4 12h16v8H4z",
  undo: "M9 6 4 11l5 5 M4 11h10a5.5 5.5 0 0 1 0 11h-3",
  redo: "M15 6l5 5-5 5 M20 11H10a5.5 5.5 0 0 0 0 11h3",
  trash: "M4 7h16 M9 7V4.5h6V7 M6.5 7l1 13h9l1-13",
  zigzag: "M3 17 8 8l5 7 4-9 4 8",
  sliders: "M4 7h9 M17 7h3 M4 17h3 M11 17h9 M13 5v4 M7 15v4",
} as const;

const FILLED = new Set<IconName>(["star"]);

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  const filled = FILLED.has(name);
  return (
    <svg
      className={className ? `icon ${className}` : "icon"}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill={filled ? "currentColor" : "none"}
      fillRule={filled ? "evenodd" : undefined}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
