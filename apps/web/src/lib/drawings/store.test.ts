import { describe, expect, it, vi } from "vitest";
import { MAX_DRAWINGS, type Drawing } from "./model";
import { DrawingStore, STORAGE_KEY, loadDrawings, saveDrawings, type KeyValueStorage } from "./store";

const mk = (id: string, p = 1): Drawing => ({ id, kind: "trend", pts: [{ t: 0, p }, { t: 1, p: p + 1 }] });

class MemStorage implements KeyValueStorage {
  data = new Map<string, string>();
  fail = false;
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.fail) throw new Error("quota");
    this.data.set(k, v);
  }
}

describe("DrawingStore", () => {
  it("adds, selects and removes with undo and redo", () => {
    const s = new DrawingStore();
    s.add(mk("a"));
    s.add(mk("b"));
    expect(s.list.map((d) => d.id)).toEqual(["a", "b"]);
    expect(s.selected).toBe("b");
    s.remove("a");
    expect(s.list.map((d) => d.id)).toEqual(["b"]);
    expect(s.undo()).toBe(true);
    expect(s.list.map((d) => d.id)).toEqual(["a", "b"]);
    expect(s.redo()).toBe(true);
    expect(s.list.map((d) => d.id)).toEqual(["b"]);
    expect(s.redo()).toBe(false);
  });

  it("a drag is one undo step", () => {
    const s = new DrawingStore();
    s.add(mk("a", 10));
    s.begin();
    for (let p = 11; p <= 20; p++) s.update(mk("a", p), { history: false });
    expect(s.get("a")!.pts[0]!.p).toBe(20);
    s.undo();
    expect(s.get("a")!.pts[0]!.p).toBe(10);
    s.undo();
    expect(s.list).toHaveLength(0);
  });

  it("a new change clears the redo stack", () => {
    const s = new DrawingStore();
    s.add(mk("a"));
    s.undo();
    expect(s.canRedo).toBe(true);
    s.add(mk("b"));
    expect(s.canRedo).toBe(false);
  });

  it("clear is undoable and clears the selection", () => {
    const s = new DrawingStore();
    s.add(mk("a"));
    s.add(mk("b"));
    s.clear();
    expect(s.list).toHaveLength(0);
    expect(s.selected).toBeNull();
    s.undo();
    expect(s.list).toHaveLength(2);
  });

  it("undoing the creation of the selected drawing drops the selection", () => {
    const s = new DrawingStore();
    s.add(mk("a"));
    expect(s.selected).toBe("a");
    s.undo();
    expect(s.selected).toBeNull();
  });

  it("load replaces everything and resets history", () => {
    const s = new DrawingStore();
    s.add(mk("a"));
    s.load([mk("z")]);
    expect(s.list.map((d) => d.id)).toEqual(["z"]);
    expect(s.canUndo).toBe(false);
    expect(s.selected).toBeNull();
  });

  it("stores copies, so outside mutation does not leak in", () => {
    const s = new DrawingStore();
    const d = mk("a");
    s.add(d);
    d.pts[0]!.p = 999;
    expect(s.get("a")!.pts[0]!.p).toBe(1);
  });

  it("refuses to exceed the drawing limit", () => {
    const s = new DrawingStore();
    for (let i = 0; i < MAX_DRAWINGS; i++) expect(s.add(mk(`d${i}`))).toBe(true);
    expect(s.add(mk("extra"))).toBe(false);
    expect(s.list).toHaveLength(MAX_DRAWINGS);
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    const s = new DrawingStore();
    const fn = vi.fn();
    const off = s.subscribe(fn);
    s.add(mk("a"));
    expect(fn).toHaveBeenCalled();
    fn.mockClear();
    off();
    s.add(mk("b"));
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("persistence", () => {
  it("saves per instrument and keeps the others", () => {
    const st = new MemStorage();
    saveDrawings(st, "binance:BTC/USDT", [mk("a")]);
    saveDrawings(st, "yahoo:AAPL", [mk("b")]);
    expect(loadDrawings(st, "binance:BTC/USDT").map((d) => d.id)).toEqual(["a"]);
    expect(loadDrawings(st, "yahoo:AAPL").map((d) => d.id)).toEqual(["b"]);
    expect(loadDrawings(st, "yahoo:MSFT")).toEqual([]);
  });

  it("removes the entry when the list becomes empty", () => {
    const st = new MemStorage();
    saveDrawings(st, "k", [mk("a")]);
    saveDrawings(st, "k", []);
    expect(JSON.parse(st.getItem(STORAGE_KEY)!).items).toEqual({});
  });

  it("survives corrupt storage and wrong versions", () => {
    const st = new MemStorage();
    st.data.set(STORAGE_KEY, "{not json");
    expect(loadDrawings(st, "k")).toEqual([]);
    st.data.set(STORAGE_KEY, JSON.stringify({ v: 2, items: { k: [mk("a")] } }));
    expect(loadDrawings(st, "k")).toEqual([]);
    expect(saveDrawings(st, "k", [mk("a")])).toBe(true);
    expect(loadDrawings(st, "k")).toHaveLength(1);
  });

  it("reports a refused write instead of throwing", () => {
    const st = new MemStorage();
    st.fail = true;
    expect(saveDrawings(st, "k", [mk("a")])).toBe(false);
  });

  it("prunes other instruments, never the current one, when over budget", () => {
    const st = new MemStorage();
    const big = (id: string): Drawing => ({ ...mk(id), kind: "text", pts: [{ t: 0, p: 1 }], text: "x".repeat(200) });
    const many = (n: number, prefix: string): Drawing[] => Array.from({ length: n }, (_, i) => big(`${prefix}${i}`));
    for (let k = 0; k < 40; k++) saveDrawings(st, `other${k}`, many(300, `o${k}-`));
    saveDrawings(st, "current", many(5, "c"));
    expect(loadDrawings(st, "current")).toHaveLength(5);
    expect(st.getItem(STORAGE_KEY)!.length).toBeLessThanOrEqual(1_500_000);
  });
});
