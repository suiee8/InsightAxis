const REDUCED = "(prefers-reduced-motion: reduce)";

export function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function motionDisabled() {
  return typeof window !== "undefined" && window.matchMedia(REDUCED).matches;
}

export function subscribeMotion(change: () => void) {
  const media = window.matchMedia(REDUCED);
  media.addEventListener("change", change);
  return () => {
    media.removeEventListener("change", change);
  };
}
