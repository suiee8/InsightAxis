"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { create } from "zustand";
import { API_URL } from "@/lib/config";
import { activeMarket, tradingPath } from "@/lib/markets";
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
  { id: "commodity", label: "Metals", value: "commodity" },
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

const TRANSPORT_LABEL = { direct: "Exchange stream", relay: "Exchange relay", poll: "Polled feed" } as const;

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
  const remove = useDashboard((s) => s.removeFromWatchlist);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [found, setFound] = useState<{
    query: string;
    filter: string;
    results: Instrument[];
    unavailable: string[];
    error?: string;
  } | null>(null);
  const [active, setActive] = useState(0);
  const [announce, setAnnounce] = useState("");
  const [attempt, setAttempt] = useState(0);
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
      try {
        const params = new URLSearchParams({ q: query, limit: "40" });
        if (asset) params.set("asset_class", asset);
        const res = await fetch(`${API_URL}/api/v1/symbols/search?${params}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`search failed (HTTP ${res.status})`);
        const body = (await res.json()) as { results: Instrument[]; unavailable_venues: string[] };
        if (ctl.signal.aborted) return;
        const results = body.results.filter((item) => !asset || item.asset_class === asset);
        setFound({ query, filter, results, unavailable: body.unavailable_venues });
        setActive(0);
        setAnnounce(`${results.length} result${results.length === 1 ? "" : "s"}`);
      } catch (e) {
        if (!ctl.signal.aborted) {
          setFound({ query, filter, results: [], unavailable: [], error: e instanceof TypeError
            ? "The market search service is unreachable. It is safe to retry."
            : "The market search service could not complete the request. It is safe to retry." });
        }
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, filter, open, attempt]);

  const query = clean(q).trim();
  const response = found && found.query === query && found.filter === filter ? found : null;
  const busy = Boolean(query && !response);
  const rows: Row[] = query
    ? (response?.results ?? []).map((inst) => ({ item: fromInstrument(inst), inst }))
    : watchlist.filter((item) => filter === "all" || item.assetClass === filter).map((item) => ({ item, inst: null }));


  const choose = (row: Row): void => {
    select(row.item);
    setOpen(false);
    const market = activeMarket(row.item.venue, row.item.symbol);
    if (!market) return;
    if (pathname === "/trading") window.history.replaceState(null, "", tradingPath(market));
    else router.push(tradingPath(market));
  };
  const addRow = (row: Row): void => {
    add(row.item);
    setAnnounce(`${row.item.symbol} added to the watchlist`);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.max(0, Math.min(rows.length - 1, a + 1)));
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
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled)");
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
      onClick={(e) => {
        if (e.target === ref.current) setOpen(false); // backdrop click
      }}
    >
      <div className="palette-inner">
        <div className="palette-search">
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={rows.length ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            placeholder="Search BTC, ETH, gold, or silver"
            aria-label="Ticker, pair, or asset name"
            value={q}
            onChange={(e) => { setQ(clean(e.target.value)); setActive(0); }}
            onKeyDown={onKeyDown}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="button mini-btn" onClick={() => setOpen(false)}>Close</button>
        </div>
        <div className="filter-list palette-filters" role="group" aria-label="Asset class">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={f.id === filter} onClick={() => { setFilter(f.id); setActive(0); }}>
              {f.label}
            </button>
          ))}
        </div>
        <p className="palette-caption">
          {response?.error ? "Market search unavailable" : busy ? "Searching exchanges…" : query ? `${rows.length} ${rows.length === 1 ? "result" : "results"} across enabled venues` : "From your watchlist"}
          {response?.unavailable.length ? ` · unavailable: ${response.unavailable.map(venueLabel).join(", ")}` : ""}
        </p>
        {response?.error ? (
          <div className="palette-error">
            <p role="alert">{response.error}</p>
            <button type="button" className="button mini-btn" onClick={() => {
              setFound(null);
              setAttempt((value) => value + 1);
              inputRef.current?.focus();
            }}>Retry search</button>
          </div>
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
                  {row.item.marketType === "perp" ? " · USDT perpetual" : ""} · {venueLabel(row.item.venue)}
                  {row.inst?.exchange && row.inst.venue === "yahoo" ? ` (${row.inst.exchange})` : ""}
                </span>
                {transport ? (
                  <span className="badge" data-state={row.inst?.delayed ? "delayed" : "planned"}>
                    {row.inst?.delayed ? "Delayed feed" : TRANSPORT_LABEL[transport]}
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className="tool"
                  aria-label={inWatch.has(k) ? `Remove ${row.item.symbol} from the watchlist` : `Add ${row.item.symbol} to the watchlist`}
                  title={inWatch.has(k) ? "Remove from watchlist" : "Add to watchlist (Alt+Enter)"}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (inWatch.has(k)) {
                      remove(k);
                      setAnnounce(`${row.item.symbol} removed from the watchlist`);
                    } else {
                      addRow(row);
                    }
                  }}
                >
                  <Icon name={inWatch.has(k) ? "minus" : "plus"} />
                </button>
              </li>
            );
          })}
          {!rows.length && !busy && !response?.error ? <li className="palette-empty">{query ? "No matches in this category." : "No saved markets in this category. Search to find one."}</li> : null}
        </ul>
        <p className="palette-foot">
          <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Alt</kbd>+<kbd>Enter</kbd> add to watchlist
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
    <button type="button" className="mast-control search-switch" onClick={() => setOpen(true)} aria-label="Search" aria-keyshortcuts="Control+K Meta+K" title="Search symbols (Ctrl+K)">
      <span>Search</span>
    </button>
  );
}
