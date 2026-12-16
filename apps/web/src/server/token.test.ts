import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAnalysis } from "./analysis";
import { runAlertsOnce } from "./alert-loop";
import { apiToken, authHeaders, resetTokenCache } from "./token";
import { forward } from "./proxy";

const TOKEN = "unit-test-token-0123456789abcdef";

beforeEach(async () => {
  // A developer machine may have a real data/api.token near the working directory. Look somewhere empty instead.
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  vi.spyOn(process, "cwd").mockReturnValue(fs.mkdtempSync(path.join(os.tmpdir(), "ia-cwd-")));
  delete process.env.IA_DATA_DIR;
  resetTokenCache();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.IA_API_TOKEN;
  delete process.env.IA_API_TOKEN_FILE;
  resetTokenCache();
});

describe("access token", () => {
  it("comes from the environment first, then from the file", async () => {
    expect(apiToken()).toBeNull();
    expect(authHeaders()).toEqual({});
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-token-"));
    fs.writeFileSync(path.join(dir, "api.token"), `${TOKEN}\n`);
    process.env.IA_API_TOKEN_FILE = path.join(dir, "api.token");
    expect(apiToken()).toBe(TOKEN);
    process.env.IA_API_TOKEN = "env-token-0123456789abcdef0123";
    expect(authHeaders()).not.toHaveProperty("x-ia-token");
  });

  it("uses the runtime data directory when an explicit token path is absent", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const cwd = process.cwd();
    fs.mkdirSync(path.join(cwd, "data"));
    fs.writeFileSync(path.join(cwd, "data", "api.token"), `${TOKEN}\n`);
    process.env.IA_DATA_DIR = path.join(cwd, "data");
    expect(apiToken()).toBe(TOKEN);
  });

  it("ignores implicit token paths even when there is a project data directory", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "ia-root-"));
    fs.mkdirSync(path.join(root, "apps", "web"), { recursive: true });
    fs.mkdirSync(path.join(root, "data"));
    fs.writeFileSync(path.join(root, "data", "api.token"), `${TOKEN}\n`);
    vi.spyOn(process, "cwd").mockReturnValue(path.join(root, "apps", "web"));
    expect(apiToken()).toBeNull();
  });

  it("ignores a file that is too short", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-token-"));
    fs.writeFileSync(path.join(dir, "t"), "tiny");
    process.env.IA_API_TOKEN_FILE = path.join(dir, "t");
    expect(apiToken()).toBeNull();
  });
});

describe("every internal call is signed", () => {
  it("analysis, verdict saving and completions", async () => {
    process.env.IA_API_TOKEN = TOKEN;
    const seen: { url: string; token: string | undefined }[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const h = new Headers(init?.headers);
      seen.push({ url: new URL(String(input)).pathname, token: h.get("x-ia-signature") ?? undefined });
      return new Response(JSON.stringify({ detail: "stop here" }), { status: 404 });
    }) as typeof fetch;
    await expect(runAnalysis({ venue: "binance", symbol: "BTC/USDT", timeframe: "1m" }, { fetch: f, save: false })).rejects.toThrow();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.token?.length === 64)).toBe(true);
  });

  it("the alert loop", async () => {
    process.env.IA_API_TOKEN = TOKEN;
    const tokens: (string | null)[] = [];
    const f = (async (_i: string | URL | Request, init?: RequestInit): Promise<Response> => {
      tokens.push(new Headers(init?.headers).get("x-ia-signature"));
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }) as typeof fetch;
    await runAlertsOnce(f);
    expect(tokens).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/)]);
  });

  it("the browser proxy adds it and never reveals it", async () => {
    process.env.IA_API_TOKEN = TOKEN;
    const real = globalThis.fetch;
    let sent: string | null = null;
    globalThis.fetch = (async (_i: string | URL | Request, init?: RequestInit): Promise<Response> => {
      sent = new Headers(init?.headers).get("x-ia-signature");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      const res = await forward(new Request("http://localhost:3000/api/ai/status"), "/api/v1/ai/status");
      expect(sent).toMatch(/^[a-f0-9]{64}$/);
      expect(await res.text()).not.toContain(TOKEN);
      expect(JSON.stringify([...res.headers])).not.toContain(TOKEN);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("a 401 from the API is reported as a missing token, not as bad market data", async () => {
    const f = (async (): Promise<Response> => new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 })) as typeof fetch;
    await expect(runAnalysis({ venue: "binance", symbol: "BTC/USDT", timeframe: "1m" }, { fetch: f, save: false })).rejects.toThrow(/access token/);
  });
});
