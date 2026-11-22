import { MAX_DRAWINGS, parseDrawings, type Drawing } from "./model";

type Listener = () => void;

const HISTORY = 60;

/** Minimal Storage subset so persistence can be tested without a browser. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = "ia.drawings.v1";
/** localStorage budget for all drawings (they are small; this is a guard, not a target). */
const MAX_BYTES = 1_500_000;

interface StoredFile {
  v: 1;
  items: Record<string, unknown>;
}

function readAll(storage: KeyValueStorage): Record<string, unknown> {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const f = JSON.parse(raw) as Partial<StoredFile>;
    return f && f.v === 1 && f.items && typeof f.items === "object" ? f.items : {};
  } catch {
    return {};
  }
}

/** Drawings for one instrument key ("venue:symbol"). */
export function loadDrawings(storage: KeyValueStorage, key: string): Drawing[] {
  return parseDrawings(readAll(storage)[key]);
}

/** Save one instrument's drawings, keeping everyone else's. Returns false if storage refused. */
export function saveDrawings(storage: KeyValueStorage, key: string, drawings: readonly Drawing[]): boolean {
  try {
    const items = readAll(storage);
    if (drawings.length === 0) delete items[key];
    else items[key] = drawings;
    let text = JSON.stringify({ v: 1, items } satisfies StoredFile);
    if (text.length > MAX_BYTES) {
      // Drop other instruments' oldest entries first; never the current one.
      for (const k of Object.keys(items)) {
        if (k === key) continue;
        delete items[k];
        text = JSON.stringify({ v: 1, items } satisfies StoredFile);
        if (text.length <= MAX_BYTES) break;
      }
    }
    storage.setItem(STORAGE_KEY, text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Drawings of the current instrument with selection and undo/redo. Every change snapshots the
 * list, so undo is exact (including moves and deletions).
 */
export class DrawingStore {
  private items: Drawing[] = [];
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private listeners = new Set<Listener>();
  private selectedId: string | null = null;

  get list(): readonly Drawing[] {
    return this.items;
  }

  get selected(): string | null {
    return this.selectedId;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Replace everything (new instrument). History is cleared. */
  load(items: readonly Drawing[]): void {
    this.items = items.map((d) => structuredClone(d));
    this.undoStack = [];
    this.redoStack = [];
    this.selectedId = null;
    this.emit();
  }

  get(id: string): Drawing | undefined {
    return this.items.find((d) => d.id === id);
  }

  select(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    this.emit();
  }

  add(d: Drawing): boolean {
    if (this.items.length >= MAX_DRAWINGS) return false;
    this.commit(() => this.items.push(structuredClone(d)));
    this.selectedId = d.id;
    this.emit();
    return true;
  }

  /** Apply a change that should be one undo step (call `begin()` first for drags). */
  update(d: Drawing, opts: { history?: boolean } = {}): void {
    const i = this.items.findIndex((x) => x.id === d.id);
    if (i < 0) return;
    if (opts.history === false) {
      this.items[i] = structuredClone(d);
      this.emit();
      return;
    }
    this.commit(() => {
      this.items[i] = structuredClone(d);
    });
    this.emit();
  }

  /** Snapshot before a continuous edit (drag) so the whole drag is a single undo step. */
  begin(): void {
    this.pushUndo();
  }

  remove(id: string): void {
    if (!this.get(id)) return;
    this.commit(() => {
      this.items = this.items.filter((d) => d.id !== id);
    });
    if (this.selectedId === id) this.selectedId = null;
    this.emit();
  }

  clear(): void {
    if (this.items.length === 0) return;
    this.commit(() => {
      this.items = [];
    });
    this.selectedId = null;
    this.emit();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (prev === undefined) return false;
    this.redoStack.push(JSON.stringify(this.items));
    this.items = parseDrawings(JSON.parse(prev));
    if (this.selectedId && !this.get(this.selectedId)) this.selectedId = null;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (next === undefined) return false;
    this.undoStack.push(JSON.stringify(this.items));
    this.items = parseDrawings(JSON.parse(next));
    if (this.selectedId && !this.get(this.selectedId)) this.selectedId = null;
    this.emit();
    return true;
  }

  private commit(change: () => void): void {
    this.pushUndo();
    change();
  }

  private pushUndo(): void {
    this.undoStack.push(JSON.stringify(this.items));
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  private emit(): void {
    this.listeners.forEach((l) => l());
  }
}
