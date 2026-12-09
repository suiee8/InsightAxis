"use client";
import { useEffect, useSyncExternalStore } from "react";
import { motionDisabled, setMotionDisabled, subscribeMotion } from "@/lib/motion";
const server = () => false;
export function MotionControl() {
  const disabled = useSyncExternalStore(subscribeMotion,motionDisabled,server);
  useEffect(() => { document.documentElement.dataset.motion = disabled ? "off" : "on"; },[disabled]);
  return <button type="button" className="mast-control" aria-label="Reduce motion" aria-pressed={disabled}
    title="Pauses decorative motion. System reduced-motion preference always applies." onClick={()=>setMotionDisabled(!disabled)}>
    Motion {disabled ? "off" : "on"}
  </button>;
}
