const KEY = "ia.motion";
const CHANGE = "ia:motion";
export function motionDisabled() {
  if (typeof window === "undefined") return false;
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches || localStorage.getItem(KEY) === "off"; }
  catch { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
}
export function setMotionDisabled(disabled: boolean) {
  try { localStorage.setItem(KEY, disabled ? "off" : "system"); } catch { return; }
  window.dispatchEvent(new Event(CHANGE));
}
export function subscribeMotion(change: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change",change);
  window.addEventListener(CHANGE,change);
  window.addEventListener("storage",change);
  return () => {
    media.removeEventListener("change",change);
    window.removeEventListener(CHANGE,change);
    window.removeEventListener("storage",change);
  };
}
