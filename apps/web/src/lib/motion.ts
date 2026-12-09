const KEY = "ia.motion";
const TEMPLATE_KEY = "facet.motion.v1";
const CHANGE = "ia:motion";
const REDUCED = "(prefers-reduced-motion: reduce)";
let temporary: "on" | "off" | undefined;

export function motionDisabled() {
  if (typeof window === "undefined") return false;
  let preference: string | null | undefined = temporary;
  try { preference ??= localStorage.getItem(KEY) ?? localStorage.getItem(TEMPLATE_KEY); }
  catch { /* The current session can still toggle motion. */ }
  if (preference === "on" || preference === "off") return preference === "off";
  return window.matchMedia(REDUCED).matches;
}

export function setMotionDisabled(disabled: boolean) {
  const preference = disabled ? "off" : "on";
  try {
    localStorage.setItem(KEY, preference);
    temporary = undefined;
  } catch {
    temporary = preference;
  }
  window.dispatchEvent(new Event(CHANGE));
}

export function subscribeMotion(change: () => void) {
  const media = window.matchMedia(REDUCED);
  const storage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === TEMPLATE_KEY || event.key === null) change();
  };
  media.addEventListener("change", change);
  window.addEventListener(CHANGE, change);
  window.addEventListener("storage", storage);
  return () => {
    media.removeEventListener("change", change);
    window.removeEventListener(CHANGE, change);
    window.removeEventListener("storage", storage);
  };
}
