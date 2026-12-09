const paths = {
  wave: "M2 12q3-8 6 0t6 0 6 0",
  still: "M4 11h16m-16 3h16",
  grid: "M4 5h16v14H4zM4 12h16m-8-7v14",
  search: "M10.8 4.5a6.3 6.3 0 1 0 0 12.6 6.3 6.3 0 0 0 0-12.6zm4.5 10 5 5",
  star: "m12 3 2 6 6 3-6 2-2 7-2-7-6-2 6-3z",
  bookmark: "M7 4h10v16l-5-4-5 4z",
  rotate: "M18 7a7 7 0 1 0 1 9m-1-13v5h-5",
  download: "M12 4v11m-3-3 3 3 3-3M5 16v4h14v-4",
  cube: "m5 8 7-4 7 4v8l-7 4-7-4zm0 0 7 4 7-4m-7 4v8",
  plus: "M6 11h12m-6-6v12",
  minus: "M6 11h12",
  reset: "M7 7a7 7 0 1 1-2 8m0-11v5h5",
  list: "M8 6h12M8 11h12M8 16h12M4 6h1m-1 5h1m-1 5h1",
  wire: "m3 17 9-13 9 13zM3 17l9-7 9 7m-9-7v7",
  back: "M19 12H5m5-5-5 5 5 5",
  pulse: "M3 13h4l2-6 4 11 3-7 2 2h3",
  cursor: "m6 4 12 10-6 1-3 5z",
  trend: "m4 17 5-5 4 2 7-8m-5 0h5v5",
  ray: "m6 18 13-11m-5 0h5v5M3 18h3v3H3z",
  hray: "M4 10h4v4H4zm4 2h13m-4-3 4 3-4 3",
  hline: "M3 11h6m3 0h9",
  vline: "M11 3v6m0 3v9",
  channel: "m4 14 10-9M9 20l11-10M4 14l5 6",
  fib: "M5 4h13M5 10h13M5 14h13M5 19h13M5 19l13-15",
  fibext: "M5 5h13M5 11h13M5 18h13m-13 0 6-9 3 3 4-7",
  rect: "M5 5h14v14H5z",
  measure: "m3 15 12-12 6 6L9 21zm5-2 2 2m2-6 2 2m2-6 2 2",
  text: "M5 6h14m-7 0v13m-4 0h8",
  position: "M5 5h14v14H5zm0 7h14m-7-5v3m-2-1h4m-4 7h4",
  undo: "m9 5-4 4 4 4M5 9h8a5 5 0 0 1 0 10h-3",
  redo: "m15 5 4 4-4 4m4-4h-8a5 5 0 0 0 0 10h3",
  trash: "M4 6h16M9 6V3h6v3M7 6l1 14h8l1-14m-7 4v6m4-6v6",
  zigzag: "m3 17 5-8 5 6 4-10 4 8",
  sliders: "M4 8h5m4 0h7M4 16h8m4 0h4M9 5v6m3 2v6",
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className ? `icon ${className}` : "icon"} viewBox="0 0 24 24"
      aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={1.7}
      strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
