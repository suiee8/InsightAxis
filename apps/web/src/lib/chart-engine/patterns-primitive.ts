import type { Candidate, DegreeId, EwState } from "@insightaxis/ew-engine";
import type { PatternBook, Layer, ChartPatternEvent, StructureEvent, SweepEvent, SwingEvent } from "@insightaxis/patterns";
import { lineAt } from "@insightaxis/patterns";
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { Mapper } from "../drawings/model";
import { CHART_LABEL } from "./patterns-layers";
import type { DrawingPalette } from "./theme";

export interface PatternSource {
  book: PatternBook;
  layers(): ReadonlySet<Layer>;
  mapper(): Mapper | null;
  colors(): DrawingPalette;
  formatPrice(p: number): string;
  ew(): EwState;
  ewDegrees(): ReadonlySet<DegreeId>;
}

/** The best candidate of a degree that no close has invalidated yet. */
export function topCandidate(state: EwState, degree: DegreeId): Candidate | null {
  const snap = state.snapshots[degree];
  return snap?.candidates.find((c) => !state.invalidated[c.id]) ?? null;
}

const FONT = "10.5px 'SFMono-Regular', Consolas, 'Liberation Mono', monospace";
/** Above this many bars on screen, per-swing labels are skipped (they would be unreadable). */
const MAX_LABEL_BARS = 600;
/** Lines may start this many bars before the left edge and still reach into view. */
const LOOKBACK_BARS = 400;

/** Draws structure and pattern events (everything except candlestick markers) over the price series. */
export class PatternsPrimitive implements ISeriesPrimitive<Time> {
  private requestUpdate: (() => void) | null = null;
  private readonly view: IPrimitivePaneView;

  constructor(private readonly src: PatternSource) {
    const renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) };
    this.view = { zOrder: () => "normal", renderer: () => renderer };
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

  private draw(target: CanvasRenderingTarget2D): void {
    const layers = this.src.layers();
    const m = this.src.mapper();
    if (!m || (layers.size === 0 && this.src.ewDegrees().size === 0)) return;
    const left = m.t(0);
    const right = m.t(m.width);
    if (left === null || right === null) return;
    const t0 = Math.min(left, right);
    const t1 = Math.max(left, right);
    const bars = (t1 - t0) / m.tfMs;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, m.width, m.height);
      ctx.clip();
      ctx.font = FONT;
      ctx.textBaseline = "middle";
      const c = this.src.colors();
      const book = this.src.book;
      const back = LOOKBACK_BARS * m.tfMs;
      if (layers.has("zone")) this.zones(ctx, m, c, t1);
      if (layers.has("structure")) for (const e of book.between<StructureEvent>("structure", t0, t1 + m.tfMs)) this.structure(ctx, m, c, e);
      if (layers.has("sweep")) for (const e of book.between<SweepEvent>("sweep", t0, t1 + m.tfMs)) this.sweep(ctx, m, c, e);
      if (layers.has("chart")) {
        // Every pattern gets its boundary and breakout dot; only the two newest in view also get a target line, so older ones do not pile up.
        const list = book.between<ChartPatternEvent>("chart", t0 - back, t1);
        list.forEach((e, i) => this.chart(ctx, m, c, e, i >= list.length - 2));
      }
      this.ew(ctx, m, c);
      if (layers.has("swing") && bars <= MAX_LABEL_BARS) for (const e of book.between<SwingEvent>("swing", t0 - m.tfMs * 10, t1)) this.swing(ctx, m, c, e);
      ctx.restore();
    });
  }

  /** Best live count per enabled degree: wave path, labels, invalidation level and (if developing) next-wave targets. */
  private ew(ctx: Ctx, m: Mapper, c: DrawingPalette): void {
    const shown = this.src.ewDegrees();
    const state = this.src.ew();
    const style: Record<DegreeId, { color: string; width: number; wrap: (s: string) => string }> = {
      major: { color: c.accent, width: 2.4, wrap: (s) => `[${s}]` },
      intermediate: { color: c.ink, width: 1.6, wrap: (s) => s },
      minor: { color: c.muted, width: 1, wrap: (s) => `(${s})` },
    };
    for (const id of ["major", "intermediate", "minor"] as const) {
      if (!shown.has(id)) continue;
      const cand = topCandidate(state, id);
      if (!cand) continue;
      const st = style[id];
      const px = cand.points.map((p) => ({ x: m.x(p.t), y: m.y(p.price), label: p.label }));
      if (px.some((p) => p.x === null || p.y === null)) continue;
      ctx.beginPath();
      px.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x as number, p.y as number) : ctx.lineTo(p.x as number, p.y as number)));
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.width;
      ctx.stroke();
      px.forEach((p, i) => {
        const prev = px[i - 1];
        const next = px[i + 1];
        const up = prev ? (p.y as number) < (prev.y as number) : next ? (p.y as number) < (next.y as number) : true;
        label(ctx, st.wrap(p.label), (p.x as number) - 8, (p.y as number) + (up ? -11 : 11), c, st.color);
      });
      const lastPt = px[px.length - 1];
      const yi = m.y(cand.invalidation.price);
      if (lastPt && yi !== null) {
        line(ctx, lastPt.x as number, yi, m.width, yi, c.down, 1, [6, 4]);
        label(ctx, `${id} ${cand.type}: invalid ${cand.invalidation.side === "below" ? "below" : "above"} ${this.src.formatPrice(cand.invalidation.price)}`, Math.max(4, m.width - 250), yi + (cand.invalidation.side === "below" ? 10 : -10), c, c.down);
      }
      if (lastPt && cand.status === "developing") {
        for (const t of cand.targets) {
          const yt = m.y(t.price);
          if (yt === null) continue;
          line(ctx, lastPt.x as number, yt, m.width, yt, st.color, 1, [2, 4]);
          label(ctx, `${t.label} ${this.src.formatPrice(t.price)}`, Math.max(4, m.width - 280), yt - 9, c, st.color);
        }
      }
    }
  }

  private zones(ctx: Ctx, m: Mapper, c: DrawingPalette, t1: number): void {
    for (const st of this.src.book.zoneStates()) {
      const z = st.zone;
      if (z.t0 > t1) continue;
      const x0 = m.x(z.t0);
      const xe = st.mitigatedT !== null ? m.x(st.mitigatedT) : m.width;
      const yt = m.y(z.top);
      const yb = m.y(z.bottom);
      if (x0 === null || xe === null || yt === null || yb === null || xe < 0 || x0 > m.width) continue;
      const demand = z.side === "demand";
      const used = st.mitigatedT !== null;
      ctx.globalAlpha = used ? 0.35 : 1;
      ctx.fillStyle = demand ? c.fillUp : c.fillDown;
      ctx.fillRect(x0, Math.min(yt, yb), Math.max(1, xe - x0), Math.max(1, Math.abs(yb - yt)));
      ctx.strokeStyle = demand ? c.up : c.down;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, Math.min(yt, yb) + 0.5, Math.max(1, xe - x0), Math.max(1, Math.abs(yb - yt)));
      const state = used ? "mitigated" : st.testedT !== null ? `tested ${st.touches}x` : "fresh";
      label(ctx, `${demand ? "Demand" : "Supply"} · ${state}`, Math.max(2, x0) + 3, Math.min(yt, yb) - 8, c, demand ? c.up : c.down);
      ctx.globalAlpha = 1;
    }
  }

  private structure(ctx: Ctx, m: Mapper, c: DrawingPalette, e: StructureEvent): void {
    const x1 = m.x(e.from.t);
    const x2 = m.x(e.t);
    const y = m.y(e.level);
    if (x1 === null || x2 === null || y === null) return;
    const color = e.dir === "up" ? c.up : c.down;
    line(ctx, x1, y, x2, y, color, e.kind === "CHoCH" ? 1.6 : 1, [5, 4]);
    label(ctx, e.kind, (x1 + x2) / 2 - 14, y + (e.dir === "up" ? -9 : 9), c, color);
  }

  private sweep(ctx: Ctx, m: Mapper, c: DrawingPalette, e: SweepEvent): void {
    const x1 = m.x(e.poolT);
    const x2 = m.x(e.t);
    const y = m.y(e.level);
    const ye = m.y(e.extreme);
    if (x1 === null || x2 === null || y === null || ye === null) return;
    const color = e.side === "high" ? c.down : c.up; // highs swept: bearish read; lows swept: bullish read
    line(ctx, x1, y, x2, y, color, 1, [2, 3]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x2, ye);
    ctx.lineTo(x2 - 4, ye + (e.side === "high" ? -7 : 7));
    ctx.lineTo(x2 + 4, ye + (e.side === "high" ? -7 : 7));
    ctx.closePath();
    ctx.fill();
    label(ctx, `${e.touches >= 2 ? "Equal " : ""}${e.side === "high" ? "highs" : "lows"} swept`, x2 + 6, ye + (e.side === "high" ? -9 : 9), c, color);
  }

  private chart(ctx: Ctx, m: Mapper, c: DrawingPalette, e: ChartPatternEvent, withTarget: boolean): void {
    const color = e.dir === "bull" ? c.up : c.down;
    const px = e.points.map((p) => ({ x: m.x(p.t), y: m.y(p.p) }));
    if (px.some((p) => p.x === null || p.y === null)) return;
    ctx.beginPath();
    px.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x as number, p.y as number) : ctx.lineTo(p.x as number, p.y as number)));
    ctx.strokeStyle = c.muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    const bx = m.x(e.t);
    if (bx === null) return;
    for (const ln of [e.line, e.line2]) {
      if (!ln) continue;
      const xa = m.x(ln[0].t);
      const ya = m.y(ln[0].p);
      const yb = m.y(lineAt(ln, e.t));
      if (xa !== null && ya !== null && yb !== null) line(ctx, xa, ya, bx, yb, color, 1.5);
    }
    const yl = m.y(e.level);
    if (yl !== null) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(bx, yl, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!withTarget) return;
    const yt = m.y(e.target);
    const xt = m.x(e.t + 20 * m.tfMs);
    if (yt !== null && xt !== null) {
      line(ctx, bx, yt, xt, yt, color, 1, [6, 4]);
      label(ctx, `${CHART_LABEL[e.kind] ?? e.kind} target ${this.src.formatPrice(e.target)}`, bx + 4, yt + (e.dir === "bull" ? -9 : 9), c, color);
    }
  }

  private swing(ctx: Ctx, m: Mapper, c: DrawingPalette, e: SwingEvent): void {
    const s = e.swing;
    if (!s.label) return;
    const x = m.x(s.t);
    const y = m.y(s.price);
    if (x === null || y === null) return;
    ctx.fillStyle = c.muted;
    ctx.textAlign = "center";
    ctx.fillText(s.label, x, y + (s.kind === "high" ? -9 : 10));
    ctx.textAlign = "left";
  }
}

type Ctx = CanvasRenderingContext2D;

function line(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, width: number, dash: number[] = []): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

function label(ctx: Ctx, text: string, x: number, y: number, c: DrawingPalette, color: string): void {
  const w = ctx.measureText(text).width + 8;
  ctx.fillStyle = c.labelBg;
  ctx.fillRect(x, y - 8, w, 16);
  ctx.fillStyle = color;
  ctx.fillText(text, x + 4, y + 0.5);
}
