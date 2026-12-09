"use client";

import { useEffect, useSyncExternalStore } from "react";
import { motionDisabled, setMotionDisabled, subscribeMotion } from "@/lib/motion";
import { FacetIcon } from "./facet/FacetIcon";

export function MotionControl() {
  const disabled = useSyncExternalStore(subscribeMotion, motionDisabled, () => false);
  useEffect(() => {
    document.documentElement.dataset.motion = motionDisabled() ? "off" : "on";
  }, [disabled]);

  return (
    <button type="button" className="facet-motion-switch" aria-label="Motion" aria-pressed={!disabled}
      title="Toggle decorative motion" onClick={() => setMotionDisabled(!disabled)}>
      <FacetIcon name={disabled ? "still" : "wave"} /><span>Motion {disabled ? "off" : "on"}</span>
    </button>
  );
}
