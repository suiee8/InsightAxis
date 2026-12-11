const REDUCED = "(prefers-reduced-motion: reduce)";

export function motionDisabled() {
  return typeof window !== "undefined" && window.matchMedia(REDUCED).matches;
}
