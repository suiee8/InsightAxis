"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { create } from "zustand";
import { API_URL } from "@/lib/config";
import { fromInstrument, useDashboard, watchKey, type WatchItem } from "@/lib/dashboard-store";
import type { Instrument } from "@/lib/market/types";
import { venueLabel } from "../dashboard/FeedBadge";
import { Icon } from "../icons";

export const usePalette = create<{ open: boolean; setOpen(open: boolean): void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

const FILTERS = [
  { id: "all", label: "All", value: null },
  { id: "crypto", label: "Crypto", value: "crypto" },
  { id: "equity", label: "Stocks", value: "equity" },
  { id: "etf", label: "ETFs", value: "etf" },
  { id: "forex", label: "Forex", value: "forex" },
  { id: "commodity", label: "Commodities", value: "commodity" },
  { id: "index", label: "Indices", value: "index" },
] as const;

const CLASS_LABEL: Record<string, string> = {
  crypto: "Crypto",
  equity: "Stock",
  etf: "ETF",
  fund: "Fund",
  forex: "Forex",
  commodity: "Commodity",
  index: "Index",
  other: "Other",
};

const TRANSPORT_LABEL = { direct: "Live", relay: "Live · relay", poll: "Delayed" } as const;

/** Keep only characters the search API accepts. */
const clean = (q: string): string => q.replace(/[^\w\s./:=^&-]/g, "").slice(0, 40);

interface Row {
  item: WatchItem;
  inst: Instrument | null;
}

export function CommandPalette() {
  const open = usePalette((s) => s.open);
  const setOpen = usePalette((s) => s.setOpen);
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const select = useDashboard((s) => s.select);
  const watchlist = useDashboard((s) => s.watchlist);
  const add = useDashboard((s) => s.addToWatchlist);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [found, setFound] = useState<{ query: string; filter: string; results: Instrument[] } | null>(null);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [announce, setAnnounce] = useState("");
  const listId = useId();

  // Global shortcut: Ctrl+K / Cmd+K, and "/" when not typing.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
      if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setOpen(!usePalette.getState().open);
      } else if (e.key === "/" && !typing && !usePalette.getState().open) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      requestAnimationFrame(() => inputRef.current?.select());
    } else if (!open && d.open) d.close();
  }, [open]);

  // Debounced search.
  useEffect(() => {
    const query = clean(q).trim();
    if (!open || !query) return;
    const ctl = new AbortController();
    const asset = FILTERS.find((f) => f.id === filter)?.value;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const params = new URLSearchParams({ q: query, limit: "40" });
        if (asset) params.set("asset_class", asset);
        const res = await fetch(`${API_URL}/api/v1/symbols/search?${params}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`search failed (HTTP ${res.status})`);
        const body = (await res.json()) as { results: Instrument[]; unavailable_venues: string[] };
        setFound({ query, filter, results: body.results });
        setUnavailable(body.unavailable_venues);
        setError(null);
        setActive(0);
        setAnnounce(`${body.results.length} result${body.results.length === 1 ? "" : "s"}`);
      } catch (e) {
        if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : "search failed");
      } finally {
        if (!ctl.signal.aborted) setBusy(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, filter, open]);

  const query = clean(q).trim();
  const results = found && query && found.query === query && found.filter === filter ? found.results : null;
  const rows: Row[] = results ? results.map((inst) => ({ item: fromInstrument(inst), inst })) : watchlist.map((item) => ({ item, inst: null }));

  const choose = (row: Row): void => {
    select(row.item);
    setOpen(false);
    if (pathname !== "/") router.push("/");
  };
  const addRow = (row: Row): void => {
    add(row.item);
    setAnnounce(`${row.item.symbol} added to the watchlist`);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      const row = rows[active];
      if (!row) return;
      e.preventDefault();
      if (e.altKey) addRow(row);
      else choose(row);
    }
  };

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const inWatch = new Set(watchlist.map(watchKey));

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Search symbols"
      onClose={() => setOpen(false)}
      onClick={(e) => {
        if (e.target === ref.current) setOpen(false); // backdrop click
      }}
    >
      <div className="palette-inner">
        <div className="palette-search">
          <Icon name="atlas" />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={rows.length ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            placeholder="Search any asset: BTC, AAPL, EURUSD, gold, S&P 500…"
            value={q}
            onChange={(e) => setQ(clean(e.target.value))}
            onKeyDown={onKeyDown}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="filter-list palette-filters" role="group" aria-label="Asset class">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        <p className="palette-caption">
          {results ? (busy ? "Searching…" : `${results.length} results across exchanges and Yahoo Finance`) : "Watchlist"}
          {unavailable.length && results ? ` · unavailable now: ${unavailable.map(venueLabel).join(", ")}` : ""}
        </p>
        {error && query ? (
          <p className="palette-error" role="alert">
            {error}. Is the API running?
          </p>
        ) : null}
        <ul className="palette-list" id={listId} role="listbox" aria-label="Results">
          {rows.map((row, i) => {
            const k = watchKey(row.item);
            const transport = row.inst?.transport;
            return (
              <li
                key={k}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="palette-row"
                onMouseMove={() => setActive(i)}
                onClick={() => choose(row)}
              >
                <span className="palette-sym">{row.item.symbol}</span>
                <span className="palette-name">{row.item.name}</span>
                <span className="palette-meta" title={row.inst?.exchange || undefined}>
                  {CLASS_LABEL[row.item.assetClass] ?? row.item.assetClass}
                  {row.item.marketType === "perp" ? " · perp" : ""} · {venueLabel(row.item.venue)}
                  {row.inst?.exchange && row.inst.venue === "yahoo" ? ` (${row.inst.exchange})` : ""}
                </span>
                {transport ? (
                  <span className="badge" data-state={transport === "poll" ? "delayed" : "live"}>
                    {TRANSPORT_LABEL[transport]}
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className="tool"
                  aria-label={inWatch.has(k) ? `${row.item.symbol} is in the watchlist` : `Add ${row.item.symbol} to the watchlist`}
                  title={inWatch.has(k) ? "In watchlist" : "Add to watchlist (Alt+Enter)"}
                  disabled={inWatch.has(k)}
                  onClick={(e) => {
                    e.stopPropagation();
                    addRow(row);
                  }}
                >
                  <Icon name={inWatch.has(k) ? "bookmark" : "plus"} />
                </button>
              </li>
            );
          })}
          {results && !results.length && !busy ? <li className="palette-empty">No matches. Try a ticker (AAPL), a pair (ETH/USDT) or a name (gold).</li> : null}
        </ul>
        <p className="palette-foot">
          <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Alt</kbd>+<kbd>Enter</kbd> add to watchlist · Yahoo data is free, delayed and for personal use
        </p>
        <div className="sr-only" aria-live="polite">
          {announce}
        </div>
      </div>
    </dialog>
  );
}

export function SearchButton() {
  const setOpen = usePalette((s) => s.setOpen);
  return (
    <button type="button" className="motion-switch search-switch" onClick={() => setOpen(true)} aria-keyshortcuts="Control+K Meta+K" title="Search symbols (Ctrl+K)">
      <Icon name="atlas" />
      <span>Search</span>
      <kbd aria-hidden="true">⌘K</kbd>
    </button>
  );
}
