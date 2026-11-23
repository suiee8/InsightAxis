import type { ChartTimeRange, LightweightEngine } from "./lightweight";

export class ChartSync {
  private readonly charts = new Set<LightweightEngine>();
  private active: LightweightEngine | null = null;
  private range: ChartTimeRange | null = null;
  private relaying = false;

  attach(chart: LightweightEngine, host: HTMLElement): () => void {
    this.charts.add(chart);
    this.active ??= chart;
    const activate = () => { this.active = chart; };
    host.addEventListener("pointerenter", activate);
    host.addEventListener("focusin", activate);
    chart.setSyncListener({
      range: (range) => {
        if (this.active !== chart || this.relaying) return;
        this.range = range;
        this.broadcast(chart, (other) => other.syncRange(range));
      },
      crosshair: (time) => {
        if (this.active === chart) this.broadcast(chart, (other) => other.syncCrosshair(time));
      },
    });
    this.align(chart);
    return () => {
      chart.setSyncListener(null);
      host.removeEventListener("pointerenter", activate);
      host.removeEventListener("focusin", activate);
      this.charts.delete(chart);
      if (this.active === chart) this.active = this.charts.values().next().value ?? null;
      if (!this.active) this.range = null;
    };
  }

  align(chart: LightweightEngine): void {
    if (this.active === chart) {
      const range = chart.visibleTimeRange();
      if (range) {
        this.range = range;
        this.broadcast(chart, (other) => other.syncRange(range));
      }
    } else if (this.range) chart.syncRange(this.range);
  }

  private broadcast(source: LightweightEngine, update: (chart: LightweightEngine) => void): void {
    if (this.relaying) return;
    this.relaying = true;
    try {
      for (const chart of this.charts) if (chart !== source) update(chart);
    } finally {
      this.relaying = false;
    }
  }
}
