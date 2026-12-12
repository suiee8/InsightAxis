/** Calls the AI settings proxy (/api/ai/...). Throws the server's plain-language message on failure. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/ai/${path}`, { ...init, headers: { "content-type": "application/json" } });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
  if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`);
  return body as T;
}

export interface UsageView {
  day: string;
  resets: string;
  budgets: { daily_requests: number | null; daily_tokens: number | null };
  used: { requests: number; tokens: number };
  tokens_estimated: number;
  failures: number;
  providers: { id: string; label: string; requests: number; failures: number; tokens: number; tokens_estimated: number; last_minute: number; rpm: number | null; rpd: number | null; tpd: number | null }[];
  note: string;
}

export interface TaskChainView {
  id: string;
  label: string;
  model: string;
}

export interface StatusView {
  master_secret: string;
  chains: Record<string, TaskChainView[]>;
  task_chains: Record<string, string[] | null>;
}

export interface EnvKey {
  preset: string;
  name: string;
  variables: string[];
  present: string | null;
  already_added: boolean;
}

export const TASKS = [
  { id: "verdict", label: "Writing verdicts" },
  { id: "chat", label: "Chat about a verdict" },
  { id: "post_trade_review", label: "Weekly post-trade review" },
] as const;
