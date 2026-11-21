"use client";

import { useSyncExternalStore } from "react";

/**
 * Motion preference, mirroring the template: the default follows
 * prefers-reduced-motion; an explicit choice is stored in this browser.
 * The pre-paint script (MOTION_BOOT_SCRIPT) applies the html classes before
 * first paint so there is no flash of animation.
 */
export const MOTION_KEY = "ia.motion.v1";

export const MOTION_BOOT_SCRIPT = `(function(){try{var p=localStorage.getItem('${MOTION_KEY}');var r=window.matchMedia('(prefers-reduced-motion: reduce)').matches;var on=p==='on'||(p!=='off'&&!r);var d=document.documentElement;d.classList.toggle('motion-off',!on);d.classList.toggle('motion-enabled',on&&(p==='on'||p==='off'));}catch(e){}})();`;

type Listener = () => void;
const listeners = new Set<Listener>();

function read(): boolean {
  if (typeof document === "undefined") return true;
  return !document.documentElement.classList.contains("motion-off");
}

function stored(): string | null {
  try {
    return localStorage.getItem(MOTION_KEY);
  } catch {
    return null;
  }
}

function apply(on: boolean, explicit: boolean): void {
  const d = document.documentElement;
  d.classList.toggle("motion-off", !on);
  d.classList.toggle("motion-enabled", on && explicit);
  listeners.forEach((l) => l());
}

let mediaBound = false;
function bindMedia(): void {
  if (mediaBound || typeof window === "undefined") return;
  mediaBound = true;
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", () => {
    const p = stored();
    if (p !== "on" && p !== "off") apply(!media.matches, false);
  });
}

export function setMotion(on: boolean): void {
  try {
    localStorage.setItem(MOTION_KEY, on ? "on" : "off");
  } catch {
    /* Preference applies to this visit only. */
  }
  apply(on, true);
}

function subscribe(l: Listener): () => void {
  bindMedia();
  listeners.add(l);
  return () => listeners.delete(l);
}

/** True when ambient motion (3D, stars, particles) is allowed. Server snapshot: true. */
export function useMotion(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}

export function motionNow(): boolean {
  return read();
}

export function subscribeMotion(l: Listener): () => void {
  return subscribe(l);
}
