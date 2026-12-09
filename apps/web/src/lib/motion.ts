const REDUCED = "(prefers-reduced-motion: reduce)";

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
