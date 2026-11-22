import type { IndicatorBank } from "@insightaxis/indicators";
import type { BarEvent } from "./live-bar";
import type { Bar, BarUpdate } from "./types";

/**
 * Applies bar events to one stream's state: the bar array (closed bars plus at most one
 * trailing forming bar) and the indicator bank. Events from any source (browser-direct
 * assembler, backend relay, reconnect backfill) go through here, so the chart, the bar
 * array and the indicators can never disagree.
 *
 * Returns the chart updates in ascending time order, or "resync" when history must reload.
 */
export function applyEvents(bars: Bar[], bank: IndicatorBank, events: readonly BarEvent[]): BarUpdate[] | "resync" {
  const out: BarUpdate[] = [];
  const commitTrailing = (beforeT: number): void => {
    // A forming bar older than the incoming data has ended: commit it as it stands.
    const last = bars.at(-1);
    if (last && !last.closed && last.t < beforeT && last.t > bank.lastCommittedTime) {
      last.closed = true;
      out.push({ bar: { ...last }, ind: bank.commit(last) });
    }
  };
  for (const ev of events) {
    if (ev.kind === "resync") return "resync";
    const bar = { ...ev.bar };
    const lastCommitted = bank.lastCommittedTime;
    const last = bars.at(-1);
    if (ev.kind === "forming") {
      if (bar.t <= lastCommitted || (last && bar.t < last.t)) continue;
      commitTrailing(bar.t);
      bar.closed = false;
      const tail = bars.at(-1);
      if (tail && tail.t === bar.t) bars[bars.length - 1] = bar;
      else bars.push(bar);
      out.push({ bar: { ...bar }, ind: bank.peek(bar) });
      continue;
    }
    // close or amend: the bar is (provisionally) final.
    bar.closed = true;
    if (bar.t < lastCommitted) continue; // older than the last committed bar: not amendable in O(1)
    if (bar.t === lastCommitted) {
      const i = findIndex(bars, bar.t);
      if (i >= 0) bars[i] = bar;
      out.push({ bar: { ...bar }, ind: bank.amend(bar) });
      continue;
    }
    if (ev.kind === "amend" && !(last && last.t === bar.t)) continue; // amend for a bar we never saw
    commitTrailing(bar.t);
    const tail = bars.at(-1);
    if (tail && tail.t === bar.t) bars[bars.length - 1] = bar;
    else bars.push(bar);
    out.push({ bar: { ...bar }, ind: bank.commit(bar) });
  }
  // Keep only the last update per bar time, ascending.
  const byT = new Map<number, BarUpdate>();
  for (const u of out) {
    byT.delete(u.bar.t);
    byT.set(u.bar.t, u);
  }
  return [...byT.values()].sort((a, b) => a.bar.t - b.bar.t);
}

function findIndex(bars: readonly Bar[], t: number): number {
  for (let i = bars.length - 1; i >= 0 && i >= bars.length - 4; i--) if (bars[i]?.t === t) return i;
  return -1;
}
