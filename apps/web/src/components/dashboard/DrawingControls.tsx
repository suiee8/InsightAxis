"use client";

import { TOOL_LABEL, type DrawingKind } from "@/lib/drawings/model";

const tools = Object.entries(TOOL_LABEL) as [DrawingKind, string][];

export function DrawingControls({
  tool, onTool, canUndo, canRedo, count, onUndo, onRedo, onClear,
}: {
  tool: DrawingKind | null;
  onTool(tool: DrawingKind | null): void;
  canUndo: boolean;
  canRedo: boolean;
  count: number;
  onUndo(): void;
  onRedo(): void;
  onClear(): void;
}) {
  return (
    <div className="drawing-controls" role="group" aria-label="Drawing tools">
      <select aria-label="Drawing tool" value={tool ?? ""} onChange={(event) => onTool((event.currentTarget.value || null) as DrawingKind | null)}>
        <option value="">Select / move</option>
        {tools.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
      </select>
      <button className="button mini-btn" type="button" disabled={!canUndo} onClick={onUndo}>Undo</button>
      <button className="button mini-btn" type="button" disabled={!canRedo} onClick={onRedo}>Redo</button>
      <button className="button mini-btn" type="button" disabled={!count} onClick={onClear}>Clear drawings</button>
    </div>
  );
}
