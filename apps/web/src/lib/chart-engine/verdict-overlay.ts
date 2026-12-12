import type { OverlayItem, OverlayTone } from "@insightaxis/agent";
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { AutoscaleInfo, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { Mapper } from "../drawings/model";
import type { DrawingPalette } from "./theme";
import { colorWithAlpha, DESIGN_TOKENS } from "../design-tokens";

export interface VerdictOverlay {
  items: readonly OverlayItem[];
  /** Bar time (ms) of the verdict: plan lines start here. */
  from: number;
}

interface Source {
  overlay(): VerdictOverlay | null;
  mapper(): Mapper | null;
  colors(): DrawingPalette;
  index(t: number): number | null;
}

const FONT = "10.5px 'SFMono-Regular', Consolas, 'Liberation Mono', monospace";
/** Level lines start this many bars before the verdict so they are visible next to the price that made them. */
const LEAD_BARS = 40;

/**
 * Draws the verdict's overlay spec: entry zone, stop, targets, key levels, the primary wave path per degree and chart
 * pattern levels. Every price comes from the verdict, which took it from a packet fact. Nothing is computed here.
 * Line styles differ by role as well as by colour, so the overlay reads in the monochrome palette too.
 */
export class VerdictOverlayPrimitive implements ISeriesPrimitive<Time> {
  private requestUpdate: (() => void) | null = null;
  private readonly view: IPrimitivePaneView;

  constructor(private readonly src: Source) {
    const renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) };
    this.view = { zOrder: () => "top", renderer: () => renderer };
  }

  attached(p: SeriesAttachedParameter<Time>): void {
    this.requestUpdate = p.requestUpdate;
  }

  detached(): void {
    this.requestUpdate = null;
  }

  redraw(): void {
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view];
  }

  autoscaleInfo(start: Logical, end: Logical): AutoscaleInfo | null {
    const overlay = this.src.overlay();
    const index = overlay ? this.src.index(overlay.from) : null;
    if (!overlay || index === null || index < start || index > end) return null;
    const prices = overlay.items.flatMap(item => (item.group === "plan" || item.group === "paper" || item.group === "position") &&
      item.kind === "line" && item.price !== undefined && item.price > 0 ? [item.price] : []);
    return prices.length ? { priceRange: { minValue: Math.min(...prices), maxValue: Math.max(...prices) } } : null;
  }

  private style(tone: OverlayTone, c: DrawingPalette): { color: string; dash: number[]; width: number } {
    switch (tone) {
      case "entry":
        return { color: c.accent, dash: [], width: 1.5 };
      case "stop":
      case "risk":
        return { color: DESIGN_TOKENS.colors.semantic.down, dash: [], width: 1.5 };
      case "target":
      case "reward":
        return { color: DESIGN_TOKENS.colors.semantic.up, dash: [6, 3], width: 1.2 };
      case "invalidation":
        return { color: c.down, dash: [2, 3], width: 1 };
      case "resistance":
      case "support":
        return { color: c.muted, dash: [8, 4], width: 1 };
      case "zone":
        return { color: c.muted, dash: [], width: 1 };
      case "wave":
        return { color: c.accent, dash: [], width: 1.6 };
      case "pattern":
        return { color: c.ink, dash: [3, 3], width: 1 };
    }
  }

  private draw(target: CanvasRenderingTarget2D): void {
    const ov = this.src.overlay();
    const m = this.src.mapper();
    if (!ov || ov.items.length === 0 || !m) return;
    const c = this.src.colors();
    const x0 = m.x(ov.from - LEAD_BARS * m.tfMs) ?? 0;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, m.width, m.height);
      ctx.clip();
      ctx.font = FONT;
      ctx.textBaseline = "middle";
      const start = Math.max(0, Math.min(m.width, x0));
      const labels: { y: number; text: string; color: string }[] = [];
      for (const it of ov.items) {
        const st = this.style(it.tone, c);
        const left = it.from === undefined ? start : Math.max(0, m.x(it.from) ?? start);
        if (left >= m.width) continue;
        if (it.kind === "zone" && it.low !== undefined && it.high !== undefined) {
          const y1 = m.y(it.high);
          const y2 = m.y(it.low);
          if (y1 === null || y2 === null) continue;
          ctx.fillStyle = colorWithAlpha(st.color, it.tone === "zone" ? 0.06 : 0.14);
          ctx.fillRect(left, Math.min(y1, y2), m.width - left, Math.max(1, Math.abs(y2 - y1)));
          if (it.tone === "risk" || it.tone === "reward") continue;
          ctx.strokeStyle = st.color;
          ctx.lineWidth = 1;
          ctx.setLineDash([]);
          ctx.strokeRect(left + 0.5, Math.min(y1, y2) + 0.5, m.width - left - 1, Math.max(1, Math.abs(y2 - y1)));
          labels.push({ y: Math.min(y1, y2) - 8, text: it.label, color: st.color });
        } else if (it.kind === "line" && it.price !== undefined) {
          const y = m.y(it.price);
          if (y === null) continue;
          ctx.strokeStyle = st.color;
          ctx.lineWidth = st.width;
          ctx.setLineDash(it.group === "paper" ? [2, 4] : st.dash);
          ctx.beginPath();
          ctx.moveTo(left, Math.round(y) + 0.5);
          ctx.lineTo(m.width, Math.round(y) + 0.5);
          ctx.stroke();
          labels.push({ y, text: it.label, color: st.color });
        } else if (it.kind === "path" && it.points) {
          const px = it.points.map((p) => ({ x: m.x(p.t), y: m.y(p.price), label: p.label }));
          if (px.some((p) => p.x === null || p.y === null)) continue;
          ctx.strokeStyle = st.color;
          ctx.lineWidth = st.width;
          ctx.setLineDash(st.dash);
          ctx.beginPath();
          px.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x as number, p.y as number) : ctx.lineTo(p.x as number, p.y as number)));
          ctx.stroke();
          ctx.fillStyle = st.color;
          px.forEach((p, i) => {
            const prev = px[i - 1];
            const up = prev ? (p.y as number) < (prev.y as number) : true;
            ctx.fillText(p.label, (p.x as number) - 3, (p.y as number) + (up ? -10 : 10));
          });
        }
      }
      // Labels on the right, nudged apart so they do not overprint.
      ctx.setLineDash([]);
      labels.sort((a, b) => a.y - b.y);
      let last = -Infinity;
      for (const l of labels) {
        const y = Math.max(8, l.y, last + 13);
        if (y > m.height - 8) break;
        last = y;
        const w = ctx.measureText(l.text).width + 8;
        const x = Math.max(start, m.width - w - 70);
        ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
        ctx.fillRect(x, y - 7, w, 14);
        ctx.fillStyle = l.color;
        ctx.fillText(l.text, x + 4, y);
      }
      ctx.restore();
    });
  }
}
