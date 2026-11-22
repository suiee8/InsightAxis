import {
  POINTS_NEEDED,
  finalize,
  hitTest,
  moveHandle,
  newId,
  translate,
  type Drawing,
  type DrawingKind,
  type Mapper,
  type Pt,
} from "./model";
import type { DrawingStore } from "./store";

export interface ControllerHost {
  /** Element that receives pointer events (the chart container). */
  el: HTMLElement;
  /** Element whose top-left is the plot origin (the chart canvas root). */
  origin(): HTMLElement;
  mapper(): Mapper | null;
  /** Ask for a text label near (x, y) in plot coordinates; resolve to null on cancel. */
  askText(at: { x: number; y: number }): Promise<string | null>;
  redraw(): void;
  onToolChange?(tool: DrawingKind | null): void;
}

type Drag =
  | { mode: "handle"; id: string; index: number; moved: boolean }
  | { mode: "body"; id: string; start: Pt; original: Drawing; moved: boolean };

const SINGLE_CLICK: ReadonlySet<DrawingKind> = new Set(["hline", "vline", "hray", "text"]);

/**
 * Pointer/keyboard interaction for drawings. It listens in the capture phase and only claims
 * an event when a tool is active or the pointer is on a drawing; everything else reaches the chart
 * untouched, so panning and zooming keep working.
 */
export class DrawingController {
  tool: DrawingKind | null = null;
  draft: { kind: DrawingKind; pts: Pt[] } | null = null;
  cursor: Pt | null = null;
  hover: string | null = null;
  private drag: Drag | null = null;
  private readonly ac = new AbortController();
  private pendingText = false;

  constructor(
    private readonly store: DrawingStore,
    private readonly host: ControllerHost,
  ) {
    const o = { capture: true, signal: this.ac.signal } as const;
    const el = host.el;
    el.addEventListener("pointerdown", this.onDown, o);
    el.addEventListener("pointermove", this.onMove, o);
    el.addEventListener("pointerup", this.onUp, o);
    el.addEventListener("pointercancel", this.onUp, o);
    el.addEventListener("pointerleave", this.onLeave, o);
    // The chart library listens to mouse and touch events; keep them away from it when we own the gesture.
    for (const type of ["mousedown", "touchstart"] as const) el.addEventListener(type, this.guardStart, o);
    for (const type of ["mousemove", "mouseup", "touchmove", "touchend"] as const) el.addEventListener(type, this.guardMove, o);
  }

  destroy(): void {
    this.ac.abort();
  }

  setTool(tool: DrawingKind | null): void {
    this.tool = tool;
    this.draft = null;
    this.cursor = null;
    this.drag = null;
    if (tool) this.store.select(null);
    this.host.onToolChange?.(tool);
    this.cursorStyle();
    this.host.redraw();
  }

  /** Keyboard shortcuts while the chart has focus. Returns true when the key was used. */
  handleKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") {
      if (this.draft || this.tool) {
        this.setTool(null);
        return true;
      }
      if (this.store.selected) {
        this.store.select(null);
        return true;
      }
      return false;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.store.selected) {
      this.store.remove(this.store.selected);
      return true;
    }
    if (mod && (e.key === "z" || e.key === "Z")) {
      if (e.shiftKey) this.store.redo();
      else this.store.undo();
      return true;
    }
    if (mod && (e.key === "y" || e.key === "Y")) {
      this.store.redo();
      return true;
    }
    return false;
  }

  // ---- event plumbing ------------------------------------------------------------------------------------

  private local(e: { clientX: number; clientY: number }): { x: number; y: number; inside: boolean } | null {
    const m = this.host.mapper();
    if (!m) return null;
    const r = this.host.origin().getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return { x, y, inside: x >= 0 && y >= 0 && x <= m.width && y <= m.height };
  }

  private toPt(x: number, y: number): Pt | null {
    const m = this.host.mapper();
    if (!m) return null;
    const t = m.t(x);
    const p = m.p(y);
    return t === null || p === null ? null : { t, p };
  }

  private tolerance(e: PointerEvent): number {
    return e.pointerType === "touch" ? 14 : 7;
  }

  /** True when this gesture belongs to us (so the chart must not see it). */
  private claims(e: MouseEvent | Touch, tol = 7): boolean {
    if (this.drag) return true;
    const pos = this.local(e);
    const m = this.host.mapper();
    if (!pos || !pos.inside || !m) return false;
    if (this.tool) return true;
    return hitTest(this.store.list, m, pos.x, pos.y, tol, this.store.selected) !== null;
  }

  private guardStart = (e: Event): void => {
    const pt = e instanceof TouchEvent ? e.touches[0] : (e as MouseEvent);
    if (pt && this.claims(pt, e instanceof TouchEvent ? 14 : 7)) e.stopPropagation();
  };

  private guardMove = (e: Event): void => {
    if (this.drag || this.tool) e.stopPropagation();
  };

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const pos = this.local(e);
    const m = this.host.mapper();
    if (!pos || !m || !pos.inside) return;
    const pt = this.toPt(pos.x, pos.y);
    if (this.tool) {
      e.stopPropagation();
      e.preventDefault();
      if (pt) void this.place(this.tool, pt, pos);
      return;
    }
    const hit = hitTest(this.store.list, m, pos.x, pos.y, this.tolerance(e), this.store.selected);
    if (!hit) {
      if (this.store.selected) this.store.select(null);
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    this.store.select(hit.id);
    const d = this.store.get(hit.id);
    if (!d || !pt) return;
    this.drag =
      hit.part === "handle"
        ? { mode: "handle", id: hit.id, index: hit.handle ?? 0, moved: false }
        : { mode: "body", id: hit.id, start: pt, original: structuredClone(d), moved: false };
    try {
      this.host.el.setPointerCapture(e.pointerId);
    } catch {
      /* capture is optional */
    }
    this.cursorStyle();
  };

  private onMove = (e: PointerEvent): void => {
    const pos = this.local(e);
    const m = this.host.mapper();
    if (!pos || !m) return;
    if (this.drag) {
      e.stopPropagation();
      e.preventDefault();
      const pt = this.toPt(Math.max(0, Math.min(m.width, pos.x)), Math.max(0, Math.min(m.height, pos.y)));
      const d = this.store.get(this.drag.id);
      if (!pt || !d) return;
      if (!this.drag.moved) {
        this.store.begin(); // one undo step for the whole drag
        this.drag.moved = true;
      }
      if (this.drag.mode === "handle") this.store.update(moveHandle(d, this.drag.index, pt), { history: false });
      else {
        const o = this.drag.original;
        this.store.update(translate(o, pt.t - this.drag.start.t, pt.p - this.drag.start.p), { history: false });
      }
      return;
    }
    if (this.tool) {
      e.stopPropagation();
      this.cursor = pos.inside ? this.toPt(pos.x, pos.y) : null;
      this.host.redraw();
      return;
    }
    const hit = pos.inside && e.buttons === 0 ? hitTest(this.store.list, m, pos.x, pos.y, this.tolerance(e), this.store.selected) : null;
    const id = hit?.id ?? null;
    if (id !== this.hover || (hit && this.host.el.dataset.cursor !== (hit.part === "handle" ? "handle" : "hit"))) {
      this.hover = id;
      this.cursorStyle(hit?.part === "handle" ? "handle" : hit ? "hit" : null);
      this.host.redraw();
    }
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.drag) return;
    e.stopPropagation();
    this.drag = null;
    try {
      this.host.el.releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
    this.cursorStyle();
  };

  private onLeave = (): void => {
    if (this.cursor || this.hover) {
      this.cursor = null;
      this.hover = null;
      this.host.redraw();
    }
  };

  private cursorStyle(over: "hit" | "handle" | null = null): void {
    const el = this.host.el;
    if (this.tool) el.dataset.cursor = "draw";
    else if (this.drag) el.dataset.cursor = "grabbing";
    else if (over) el.dataset.cursor = over;
    else delete el.dataset.cursor;
  }

  // ---- placing ------------------------------------------------------------------------------------------------------

  private async place(kind: DrawingKind, pt: Pt, pos: { x: number; y: number }): Promise<void> {
    if (this.pendingText) return;
    if (SINGLE_CLICK.has(kind)) {
      let text: string | undefined;
      if (kind === "text") {
        this.pendingText = true;
        const answer = await this.host.askText(pos);
        this.pendingText = false;
        if (answer === null || answer.trim() === "") {
          this.setTool(null);
          return;
        }
        text = answer.trim().slice(0, 200);
      }
      this.commit({ id: newId(), kind, pts: [pt], ...(text ? { text } : {}) });
      return;
    }
    const draft = (this.draft ??= { kind, pts: [] });
    draft.pts.push(pt);
    if (draft.pts.length >= POINTS_NEEDED[kind]) this.commit({ id: newId(), kind, pts: finalize(kind, draft.pts) });
    else this.host.redraw();
  }

  private commit(d: Drawing): void {
    this.store.add(d);
    this.setTool(null);
  }
}
