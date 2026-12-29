import { expect, test, vi } from "vitest";
import { gridCandles } from "./candles";

function panel() {
  const series = { setData: vi.fn(), update: vi.fn() };
  const quote = vi.fn();
  return { ...gridCandles(series, quote), series, quote };
}

function tick(t: number, c: number) {
  return { bar: { t, o: 40, h: 45, l: 39, c, v: 1, closed: false }, ind: [] };
}

test("history, current candle and next minute use UTC seconds and a matching price", () => {
  const p = panel();
  p.load({
    t: Float64Array.of(60000, 120000), o: Float64Array.of(40, 41),
    h: Float64Array.of(42, 43), l: Float64Array.of(39, 40), c: Float64Array.of(41, 42),
    v: Float64Array.of(1, 1), closed: Uint8Array.of(1, 0),
  });
  expect(p.series.setData).toHaveBeenCalledWith([
    { time: 60, open: 40, high: 42, low: 39, close: 41 },
    { time: 120, open: 41, high: 43, low: 40, close: 42 },
  ]);
  expect(p.quote).toHaveBeenLastCalledWith(42);
  p.apply([tick(120000, 43), tick(180000, 44)]);
  expect(p.series.update).toHaveBeenCalledTimes(2);
  expect(p.series.update).toHaveBeenLastCalledWith({ time: 180, open: 40, high: 45, low: 39, close: 44 });
  expect(p.quote).toHaveBeenLastCalledWith(44);
});

test("a late candle cannot move the quote backwards or block another panel", () => {
  const a = panel(), b = panel();
  a.apply([tick(180000, 41)]);
  a.apply([tick(120000, 42)]);
  b.apply([tick(120000, 43)]);
  expect(a.series.update).toHaveBeenCalledTimes(1);
  expect(a.quote.mock.calls).toEqual([[41]]);
  expect(b.quote.mock.calls).toEqual([[43]]);
});
