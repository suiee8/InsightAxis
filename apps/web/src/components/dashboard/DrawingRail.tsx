"use client";

import { TOOL_LABEL, type DrawingKind } from "@/lib/drawings/model";
import { Icon, type IconName } from "../icons";

const TOOLS: DrawingKind[] = ["trend", "ray", "hray", "hline", "vline", "channel", "fib", "fibext", "rect", "measure", "position", "text"];

/** Vertical tool rail left of the chart. */
export function DrawingRail({
  tool,
  onTool,
  canUndo,
  canRedo,
  count,
  onUndo,
  onRedo,
  onClear,
}: {
  tool: DrawingKind | null;
  onTool(t: DrawingKind | null): void;
  canUndo: boolean;
  canRedo: boolean;
  count: number;
  onUndo(): void;
  onRedo(): void;
  onClear(): void;
}) {
  return (
    <div className="draw-rail" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
      <button type="button" className="tool" aria-pressed={tool === null} onClick={() => onTool(null)} title="Select and move (Esc)" aria-label="Select">
        <Icon name="cursor" />
      </button>
      <span className="rail-sep" aria-hidden="true" />
      {TOOLS.map((k) => (
        <button
          key={k}
          type="button"
          className="tool"
          aria-pressed={tool === k}
          onClick={() => onTool(tool === k ? null : k)}
          title={TOOL_LABEL[k]}
          aria-label={TOOL_LABEL[k]}
          data-tool={k}
        >
          <Icon name={k as IconName} />
        </button>
      ))}
      <span className="rail-sep" aria-hidden="true" />
      <button type="button" className="tool" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)" aria-label="Undo drawing change">
        <Icon name="undo" />
      </button>
      <button type="button" className="tool" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo drawing change">
        <Icon name="redo" />
      </button>
      <button type="button" className="tool" disabled={count === 0} onClick={onClear} title="Remove all drawings on this symbol" aria-label="Remove all drawings">
        <Icon name="trash" />
      </button>
    </div>
  );
}
