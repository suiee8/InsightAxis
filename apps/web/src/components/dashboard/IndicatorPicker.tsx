"use client";

import { CATALOG, type CatalogGroup } from "@insightaxis/indicators";
import { useEffect, useRef, useState } from "react";
import { MAX_INDICATORS, useDashboard } from "@/lib/dashboard-store";
import { Icon } from "../icons";

const GROUPS: CatalogGroup[] = ["Overlays", "Bands and stops", "Oscillators", "Volume"];

/** Popover with one checkbox per catalog indicator. Changes apply to the chart immediately. */
export function IndicatorPicker() {
  const indicators = useDashboard((s) => s.indicators);
  const toggle = useDashboard((s) => s.toggleIndicator);
  const reset = useDashboard((s) => s.resetIndicators);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const full = indicators.length >= MAX_INDICATORS;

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
        aria-controls="indicator-picker"
        onClick={() => setOpen((o) => !o)}
        title="Indicators"
        data-testid="indicator-button"
      >
        <Icon name="sliders" /> Indicators <span className="count">{indicators.length}</span>
      </button>
      {open ? (
        <div className="picker-pop" id="indicator-picker" role="group" aria-label="Indicators">
          {GROUPS.map((g) => (
            <fieldset key={g}>
              <legend>{g}</legend>
              {CATALOG.filter((c) => c.group === g).map((c) => {
                const on = indicators.includes(c.key);
                return (
                  <label key={c.key} className="check" title={c.hint}>
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(c.key)} data-key={c.key} />
                    <span>
                      {c.label}
                      <small>{c.hint}</small>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ))}
          <div className="picker-foot">
            <span>{full ? `Limit of ${MAX_INDICATORS} reached` : `${indicators.length} of ${MAX_INDICATORS}`}</span>
            <button type="button" onClick={reset}>
              Reset to default
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
