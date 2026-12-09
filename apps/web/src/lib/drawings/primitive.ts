import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import { DESIGN_TOKENS } from "../design-tokens";
import {
  FIB_EXT_LEVELS,
  FIB_LEVELS,
  clipLine,
  fibExtension,
  fibRetracement,
  finalize,
  handlesOf,
  measure,
  openR,
  positionStats,
  POINTS_NEEDED,
  type Drawing,
  type DrawingKind,
  type Mapper,
  type Pt,
} from "./model";
import type { DrawingStore } from "./store";

export interface DrawingColors {
  ink: string;
  muted: string;
  accent: string;
  up: string;
  down: string;
  fill: string;
  fillUp: string;
  fillDown: string;
  labelBg: string;
  labelText: string;
}

export interface Draft {
  kind: DrawingKind;
  pts: Pt[];
  cursor: Pt | null;
}

export interface PrimitiveSource {
  store: DrawingStore;
  mapper(): Mapper | null;
  draft(): Draft | null;
  hover(): string | null;
  /** Last traded price, for the live P/L of a position. */
  last(): number | null;
  colors(): DrawingColors;
  formatPrice(p: number): string;
  formatTime(t: number): string;
}

const FONT = "11px 'SFMono-Regular', Consolas, 'Liberation Mono', monospace";

/** One primitive draws every drawing of the instrument, so z-order and selection stay simple. */
export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private requestUpdate: (() => void) | null = null;
  private unsubscribe: (() => void) | null = null;
  private readonly view: IPrimitivePaneView;

  constructor(private readonly src: PrimitiveSource) {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target) => this.draw(target),
    };
    this.view = { zOrder: () => "top", renderer: () => renderer };
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.requestUpdate = param.requestUpdate;
    this.unsubscribe = this.src.store.subscribe(() => this.requestUpdate?.());
  }

  detached(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.requestUpdate = null;
  }

  redraw(): void {
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  private draw(target: CanvasRenderingTarget2D): void {
    const m = this.src.mapper();
    if (!m) return;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, m.width, m.height);
      ctx.clip();
      ctx.font = FONT;
      ctx.textBaseline = "middle";
      const c = this.src.colors();
      const sel = this.src.store.selected;
      const hov = this.src.hover();
      for (const d of this.src.store.list) {
        const emphasis = d.id === sel ? 2 : d.id === hov ? 1 : 0;
        drawOne(ctx, d, m, c, this.src, emphasis, 1);
      }
      const draft = this.src.draft();
      if (draft) {
        const need = POINTS_NEEDED[draft.kind];
        const base = [...draft.pts];
        if (draft.cursor && base.length < need) base.push(draft.cursor);
        while (base.length < need && base.length > 0) base.push(base[base.length - 1] as Pt);
        if (base.length === need) {
          const preview: Drawing = { id: "draft", kind: draft.kind, pts: finalize(draft.kind, base) };
          drawOne(ctx, preview, m, c, this.src, 0, 0.75);
        }
      }
      const selected = sel ? this.src.store.get(sel) : undefined;
      if (selected) {
        for (const h of handlesOf(selected, m)) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = DESIGN_TOKENS.colors.brand.canvas;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = c.accent;
          ctx.stroke();
        }
      }
      ctx.restore();
    });
  }
}

type Ctx = CanvasRenderingContext2D;

function stroke(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, width: number, dash?: number[]): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash ?? []);
  ctx.stroke();
  ctx.setLineDash([]);
}

function label(ctx: Ctx, text: string, x: number, y: number, c: DrawingColors, align: "left" | "right" | "center" = "left", color?: string): void {
  const w = ctx.measureText(text).width + 10;
  const h = 16;
  const lx = align === "left" ? x : align === "right" ? x - w : x - w / 2;
  ctx.fillStyle = c.labelBg;
  ctx.fillRect(lx, y - h / 2, w, h);
  ctx.fillStyle = color ?? c.labelText;
  ctx.textAlign = "left";
  ctx.fillText(text, lx + 5, y + 0.5);
}

function lineAt(x1: number, y1: number, x2: number, y2: number, x: number): number {
  return x2 === x1 ? y1 : y1 + ((y2 - y1) * (x - x1)) / (x2 - x1);
}

function drawOne(ctx: Ctx, d: Drawing, m: Mapper, c: DrawingColors, src: PrimitiveSource, emphasis: number, alpha: number): void {
  const px = d.pts.map((q) => ({ x: m.x(q.t), y: m.y(q.p) }));
  if (px.some((q) => q.x === null || q.y === null)) return;
  const s = px as { x: number; y: number }[];
  const W = m.width;
  const H = m.height;
  const lw = emphasis > 0 ? 2 : 1.5;
  ctx.globalAlpha = alpha;
  ctx.textAlign = "left";
  switch (d.kind) {
    case "trend":
      stroke(ctx, s[0]!.x, s[0]!.y, s[1]!.x, s[1]!.y, c.ink, lw);
      break;
    case "ray": {
      const seg = clipLine({ x1: s[0]!.x, y1: s[0]!.y, x2: s[1]!.x, y2: s[1]!.y }, W, H, false, true);
      if (seg) stroke(ctx, seg.x1, seg.y1, seg.x2, seg.y2, c.ink, lw);
      break;
    }
    case "hray":
      stroke(ctx, s[0]!.x, s[0]!.y, W, s[0]!.y, c.ink, lw);
      label(ctx, src.formatPrice(d.pts[0]!.p), W - 4, s[0]!.y, c, "right");
      break;
    case "hline":
      stroke(ctx, 0, s[0]!.y, W, s[0]!.y, c.ink, lw, [6, 4]);
      label(ctx, src.formatPrice(d.pts[0]!.p), W - 4, s[0]!.y, c, "right");
      break;
    case "vline":
      stroke(ctx, s[0]!.x, 0, s[0]!.x, H, c.ink, lw, [6, 4]);
      label(ctx, src.formatTime(d.pts[0]!.t), s[0]!.x, 12, c, "center");
      break;
    case "channel": {
      const [a, b, q] = d.pts as [Pt, Pt, Pt];
      const slope = b.t === a.t ? 0 : (b.p - a.p) / (b.t - a.t);
      const off = q.p - (a.p + slope * (q.t - a.t));
      const y2a = m.y(a.p + off);
      const y2b = m.y(b.p + off);
      if (y2a === null || y2b === null) break;
      const x1 = s[0]!.x;
      const x2 = s[1]!.x;
      if (x2 !== x1) {
        ctx.beginPath();
        ctx.moveTo(0, lineAt(x1, s[0]!.y, x2, s[1]!.y, 0));
        ctx.lineTo(W, lineAt(x1, s[0]!.y, x2, s[1]!.y, W));
        ctx.lineTo(W, lineAt(x1, y2a, x2, y2b, W));
        ctx.lineTo(0, lineAt(x1, y2a, x2, y2b, 0));
        ctx.closePath();
        ctx.fillStyle = c.fill;
        ctx.fill();
      }
      for (const [ya, yb] of [
        [s[0]!.y, s[1]!.y],
        [y2a, y2b],
      ] as const) {
        const seg = clipLine({ x1, y1: ya, x2, y2: yb }, W, H, true, true);
        if (seg) stroke(ctx, seg.x1, seg.y1, seg.x2, seg.y2, c.ink, lw);
      }
      break;
    }
    case "rect": {
      const x = Math.min(s[0]!.x, s[1]!.x);
      const y = Math.min(s[0]!.y, s[1]!.y);
      const w = Math.abs(s[1]!.x - s[0]!.x);
      const h = Math.abs(s[1]!.y - s[0]!.y);
      ctx.fillStyle = c.fill;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = lw;
      ctx.strokeRect(x, y, w, h);
      break;
    }
    case "fib": {
      const [a, b] = d.pts as [Pt, Pt];
      const xl = Math.min(s[0]!.x, s[1]!.x);
      const xr = Math.max(s[0]!.x, s[1]!.x);
      const lv = fibRetracement(a, b, FIB_LEVELS);
      let prevY: number | null = null;
      lv.forEach((l, i) => {
        const y = m.y(l.price);
        if (y === null) return;
        if (prevY !== null && i % 2 === 1) {
          ctx.fillStyle = c.fill;
          ctx.fillRect(xl, Math.min(y, prevY), xr - xl, Math.abs(y - prevY));
        }
        prevY = y;
      });
      for (const l of lv) {
        const y = m.y(l.price);
        if (y === null) continue;
        stroke(ctx, xl, y, xr, y, l.level === 0 || l.level === 1 ? c.ink : c.muted, 1);
        label(ctx, `${l.level}  ${src.formatPrice(l.price)}`, xl + 4, y - 8, c);
      }
      stroke(ctx, s[0]!.x, s[0]!.y, s[1]!.x, s[1]!.y, c.muted, 1, [4, 4]);
      break;
    }
    case "fibext": {
      const [a, b, q] = d.pts as [Pt, Pt, Pt];
      stroke(ctx, s[0]!.x, s[0]!.y, s[1]!.x, s[1]!.y, c.muted, 1, [4, 4]);
      stroke(ctx, s[1]!.x, s[1]!.y, s[2]!.x, s[2]!.y, c.muted, 1, [4, 4]);
      for (const l of fibExtension(a, b, q, FIB_EXT_LEVELS)) {
        const y = m.y(l.price);
        if (y === null) continue;
        stroke(ctx, s[2]!.x, y, W, y, l.level === 0 || l.level === 1 ? c.ink : c.muted, 1);
        label(ctx, `${l.level}  ${src.formatPrice(l.price)}`, s[2]!.x + 4, y - 8, c);
      }
      break;
    }
    case "measure": {
      const [a, b] = d.pts as [Pt, Pt];
      const r = measure(a, b, m.tfMs);
      const color = r.dPrice >= 0 ? c.up : c.down;
      const x = Math.min(s[0]!.x, s[1]!.x);
      const y = Math.min(s[0]!.y, s[1]!.y);
      ctx.fillStyle = r.dPrice >= 0 ? c.fillUp : c.fillDown;
      ctx.fillRect(x, y, Math.abs(s[1]!.x - s[0]!.x), Math.abs(s[1]!.y - s[0]!.y));
      stroke(ctx, s[0]!.x, s[0]!.y, s[1]!.x, s[1]!.y, color, lw);
      const sign = r.dPrice >= 0 ? "+" : "−";
      const text = `${sign}${src.formatPrice(Math.abs(r.dPrice))} (${sign}${Math.abs(r.pct).toFixed(2)}%)  ${r.bars} bars  ${formatSpan(r.ms)}`;
      label(ctx, text, (s[0]!.x + s[1]!.x) / 2, Math.max(14, y - 12), c, "center", color);
      break;
    }
    case "text": {
      const t = d.text || "Text";
      label(ctx, t, s[0]!.x, s[0]!.y, c, "left", c.ink);
      break;
    }
    case "position": {
      const st = positionStats(d);
      if (!st) break;
      const [e, t, stop] = s as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      const L = Math.min(e.x, t.x);
      const w = Math.max(2, Math.abs(t.x - e.x));
      const good = st.valid ? c.up : c.muted;
      ctx.fillStyle = c.fillUp;
      ctx.fillRect(L, Math.min(e.y, t.y), w, Math.abs(t.y - e.y));
      ctx.fillStyle = c.fillDown;
      ctx.fillRect(L, Math.min(e.y, stop.y), w, Math.abs(stop.y - e.y));
      stroke(ctx, L, e.y, L + w, e.y, c.ink, lw);
      stroke(ctx, L, t.y, L + w, t.y, good, lw);
      stroke(ctx, L, stop.y, L + w, stop.y, st.valid ? c.down : c.muted, lw);
      const last = src.last();
      const live = last !== null && st.valid ? `  open ${openR(st, last) >= 0 ? "+" : "−"}${Math.abs(openR(st, last)).toFixed(2)}R` : "";
      const head = st.valid
        ? `${st.side === "long" ? "Long" : "Short"}  R:R ${st.rr.toFixed(2)}${live}`
        : "Stop must be on the other side of the entry";
      label(ctx, head, L + 4, e.y + (st.side === "long" ? 12 : -12), c, "left", c.ink);
      label(ctx, `Target ${src.formatPrice(st.target)}  ${st.side === "long" ? "+" : "−"}${st.rewardPct.toFixed(2)}%`, L + 4, t.y + (st.side === "long" ? -12 : 12), c, "left", c.up);
      label(ctx, `Stop ${src.formatPrice(st.stop)}  ${st.side === "long" ? "−" : "+"}${st.riskPct.toFixed(2)}%`, L + 4, stop.y + (st.side === "long" ? 12 : -12), c, "left", c.down);
      break;
    }
  }
  ctx.globalAlpha = 1;
}

/** "3d 4h", "2h 15m", "45m": coarse and readable. */
export function formatSpan(ms: number): string {
  const sign = ms < 0 ? "−" : "";
  let s = Math.abs(ms) / 1000;
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const min = Math.floor(s / 60);
  if (d > 0) return `${sign}${d}d ${h}h`;
  if (h > 0) return `${sign}${h}h ${min}m`;
  return `${sign}${min}m`;
}
