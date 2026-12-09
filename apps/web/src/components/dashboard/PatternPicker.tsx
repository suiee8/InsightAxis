"use client";

import { useEffect, useRef, useState } from "react";
import { PATTERN_LAYERS } from "@/lib/chart-engine/patterns-layers";
import { useDashboard } from "@/lib/dashboard-store";
import { Icon } from "../icons";

/** Popover with one switch per pattern layer. Everything is off until you turn it on. */
export function PatternPicker() {
  const layers = useDashboard((s) => s.patternLayers);
  const toggle = useDashboard((s) => s.togglePatternLayer);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        if (box.current?.contains(document.activeElement)) trigger.current?.focus();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="picker" ref={box}>
      <button
        ref={trigger}
        type="button"
        className="picker-button"
        aria-expanded={open}
        aria-controls="pattern-picker"
        onClick={() => setOpen((o) => !o)}
        title="Structure and patterns"
        data-testid="pattern-button"
      >
        <Icon name="zigzag" /> Patterns <span className="count">{layers.length}</span>
      </button>
      {open ? (
        <div className="picker-pop" id="pattern-picker" role="group" aria-label="Structure and patterns">
          <fieldset>
            <legend>Detected on closed bars only</legend>
            {PATTERN_LAYERS.map((l) => (
              <label key={l.id} className="check" title={l.hint}>
                <input type="checkbox" checked={layers.includes(l.id)} onChange={() => toggle(l.id)} data-layer={l.id} />
                <span>
                  {l.label}
                  <small>{l.hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="picker-foot">
            <span>Events never change after they appear.</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
