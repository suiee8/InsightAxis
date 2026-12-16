import type { BookSample } from "@insightaxis/agent";
import { imbalance } from "@/lib/market/book";
import type { Level } from "@/lib/market/venues";

const depthOrigin = process.env.IA_BINANCE_DEPTH_WS_URL;
export const DEPTH_WS = depthOrigin === "wss://stream.binance.com:443"
  ? depthOrigin : "wss://stream.binance.com:9443";

type Ctor = new (url: string) => WebSocket;

interface Depth {
  bids?: [string, string][];
  asks?: [string, string][];
}

const lv = (rows: [string, string][] | undefined): Level[] => (rows ?? []).map(([p, q]) => [Number(p), Number(q)] as Level);

/**
 * Listens to Binance's public partial-depth stream (best 10 levels, 100 ms) for a short window and averages the
 * imbalance. This is a snapshot of right now. Exchanges publish no past books, so it has no history.
 * Resolves null when no message arrives (blocked network, closed socket, wrong symbol).
 */
export function sampleBook(
  streamSymbol: string,
  opts: { windowMs?: number; hardTimeoutMs?: number; WebSocketImpl?: Ctor; base?: string } = {},
): Promise<BookSample | null> {
  const { windowMs = 2000, hardTimeoutMs = 5000, base = DEPTH_WS } = opts;
  const WS = opts.WebSocketImpl ?? (globalThis as { WebSocket?: Ctor }).WebSocket;
  if (!WS || !/^[a-z0-9]{3,20}$/.test(streamSymbol)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let ws: WebSocket;
    let bid = 0;
    let ask = 0;
    let obiSum = 0;
    let n = 0;
    let levels = 0;
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(window);
      clearTimeout(hard);
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      resolve(n > 0 ? { obi: obiSum / n, bid: bid / n, ask: ask / n, levels, samples: n } : null);
    };
    let window: ReturnType<typeof setTimeout>;
    const hard = setTimeout(finish, hardTimeoutMs);
    try {
      ws = new WS(`${base}/ws/${streamSymbol}@depth10@100ms`);
    } catch {
      clearTimeout(hard);
      resolve(null);
      return;
    }
    window = setTimeout(finish, hardTimeoutMs);
    ws.onopen = () => {
      clearTimeout(window);
      window = setTimeout(finish, windowMs);
    };
    ws.onerror = () => finish();
    ws.onclose = () => finish();
    ws.onmessage = (ev: MessageEvent) => {
      try {
        const d = JSON.parse(String(ev.data)) as Depth;
        const r = imbalance(lv(d.bids), lv(d.asks));
        if (!r) return;
        obiSum += r.obi;
        bid += r.bid;
        ask += r.ask;
        levels = r.levels;
        n++;
      } catch {
        /* ignore a malformed frame */
      }
    };
  });
}
