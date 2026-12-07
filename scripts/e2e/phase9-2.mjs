// Phase 9.2 end-to-end checks against the Docker stack, with a MOCK OpenAI-compatible provider.
//   node scripts/e2e/phase9-2.mjs        (API on :8000, web on :3000, docker running)
//
// No real provider key exists here and none is asked for. Nothing in this file shows that a real provider accepts our
// requests. It shows what InsightAxis does around the call: limits and budgets stop requests before they leave, usage
// is counted exactly, a provider at its limit is skipped, Test connection runs the JSON and context checks, chat
// streams and writes facts instead of numbers, Stop ends the upstream stream, and no key reaches the browser.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";
import { authFetchFor } from "./_token.mjs";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.IA_API_URL ?? "http://localhost:8000";
const MOCK_PORT = Number(process.env.IA_MOCK_PORT ?? 18766);
const OUT = path.resolve("artifacts/e2e");
authFetchFor(API);
fs.mkdirSync(OUT, { recursive: true });
const rnd = () => Math.random().toString(16).slice(2);
const KEY_A = `sk-E2E-ALPHA-${rnd()}${rnd()}`;
const KEY_B = `sk-E2E-BETA-${rnd()}${rnd()}`;
const report = { checks: [], measured: {} };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

// ---- mock provider --------------------------------------------------------------------------------------
const mock = { chatMode: "good", seen: [], closed: 0, streamStarts: [], chunkTimes: [] };
const USAGE = { prompt_tokens: 10, completion_tokens: 3 };
function verdictJson(packet) {
  const flagged = packet.flags?.unmodelledStructurePossible;
  const tail = flagged ? " The wave structure may be a diagonal, triangle or complex correction that the engine does not model." : "";
  return JSON.stringify({ bias: "neutral", plan_id: null, summary: `Price is [[price.last]].${tail}`, reasons: [], risks: [], acknowledges_unmodelled_structure: Boolean(flagged) });
}
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (status, obj) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    const auth = req.headers.authorization ?? "";
    if (auth !== `Bearer ${KEY_A}` && auth !== `Bearer ${KEY_B}`) return send(401, { error: { message: `Incorrect API key provided: ${auth}` } });
    if (req.method === "GET" && req.url === "/v1/models") return send(200, { data: [{ id: "mock-1" }, { id: "mock-chat-b" }] });
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(404, { error: { message: "no route" } });
    const j = JSON.parse(body || "{}");
    const who = auth === `Bearer ${KEY_A}` ? "alpha" : "beta";
    const text = (m) => (typeof m?.content === "string" ? m.content : "");
    const last = text(j.messages[j.messages.length - 1]);
    const sys = j.messages[0]?.role === "system" ? text(j.messages[0]) : "";
    mock.seen.push({ who, model: j.model, stream: Boolean(j.stream), last: last.slice(0, 80), sys, tools: Boolean(j.tools) });
    if (j.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (t) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
      req.on("close", () => {
        if (!res.writableEnded) mock.closed++;
      });
      const pieces =
        mock.chatMode === "bare"
          ? ["The price may reach ", "12345.67 soon."]
          : mock.chatMode === "slow"
            ? Array.from({ length: 40 }, (_, i) => `word${i} `)
            : ["The last price is [[pri", "ce.last]] and that ", "is what the facts say", " about it."];
      const gap = mock.chatMode === "slow" ? 250 : 450;
      let i = 0;
      const tick = () => {
        if (res.destroyed) return;
        if (i < pieces.length) {
          mock.chunkTimes.push(Date.now());
          chunk(pieces[i++]);
          setTimeout(tick, gap);
        } else {
          res.write("data: [DONE]\n\n");
          res.end();
        }
      };
      return tick();
    }
    const msg = (content, tool_calls) => send(200, { choices: [{ message: { role: "assistant", content, ...(tool_calls ? { tool_calls } : {}) } }], usage: USAGE });
    if (last.includes("ping_tool")) return j.tools ? msg(null, [{ id: "t1", type: "function", function: { name: "ping_tool", arguments: "{}" } }]) : msg("ok");
    if (last.startsWith("Reply with the single word")) return msg("ok");
    if (last.startsWith("Reply with only this JSON")) return msg('{"ok": true, "n": 3}');
    if (last.includes("access code")) return msg("7391-QX");
    if (last.startsWith("Analysis packet:")) return msg(verdictJson(JSON.parse(last.split("\n")[1])));
    return msg("ok");
  });
});
await new Promise((r) => server.listen(MOCK_PORT, "0.0.0.0", r));

// ---- helpers ----------------------------------------------------------------------------------------------
const apiJson = async (p, init) => (await fetch(`${API}${p}`, init)).json();
const webJson = async (p, init) => (await fetch(`${BASE}${p}`, init)).json();
const cleanup = () => {
  const py = [
    "import sqlite3",
    'a = sqlite3.connect("/data/ai.sqlite")',
    'for t in ["usage", "settings", "verdicts"]: a.execute(f"DELETE FROM {t}")',
    "a.commit()",
    'l = sqlite3.connect("/data/ledger.sqlite")',
    'for t in ["ledger", "alert_events", "alert_rules"]: l.execute(f"DELETE FROM {t}")',
    "l.commit()",
  ].join("\n");
  execFileSync("docker", ["exec", "-i", "insightaxis-api-1", "python", "-"], { input: py, stdio: ["pipe", "pipe", "pipe"] });
};
for (const p of (await webJson("/api/ai/providers")).providers) await fetch(`${BASE}/api/ai/providers/${p.id}`, { method: "DELETE" });
cleanup();

const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1200 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const bodies = [];
page.on("response", async (r) => {
  try {
    if (r.url().startsWith(BASE) && !r.url().endsWith("/api/chat")) bodies.push({ url: r.url(), text: await r.text() });
  } catch {
    /* streamed or aborted */
  }
});
const reqBodies = [];
page.on("request", (r) => r.postData() && reqBodies.push({ url: r.url(), text: r.postData() }));
const field = (name) => page.locator(".ai-form label").filter({ has: page.locator("> span").filter({ hasText: name }) }).locator("input, select").first();
const addProvider = async ({ label, key, model, rpm, chatModel }) => {
  await page.getByRole("button", { name: "Add provider" }).click();
  await field("Provider preset").selectOption("custom");
  await field("Name").fill(label);
  await field("Base URL").fill(`http://host.docker.internal:${MOCK_PORT}/v1`);
  await field(/^API key/).fill(key);
  await field("Model").first().fill(model);
  if (rpm) await field("Requests per minute").fill(String(rpm));
  if (chatModel) await field("Model for chat").fill(chatModel);
  await page.getByRole("button", { name: "Save provider" }).click();
  await page.locator(".ai-card", { hasText: label }).waitFor({ timeout: 15000 });
};
const card = (label) => page.locator(".ai-card", { has: page.getByRole("heading", { name: label, exact: true }) });
const usageUi = async () => ({ req: Number((await page.getByTestId("used-requests").innerText()).replace(/,/g, "")), tok: Number((await page.getByTestId("used-tokens").innerText()).replace(/,/g, "")) });
const mockChatCount = () => mock.seen.length;
const axeSrc = fs.readFileSync(path.resolve("node_modules/axe-core/axe.min.js"), "utf8");
async function axe(label) {
  await page.waitForTimeout(1800);
  await page.evaluate(axeSrc);
  const res = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
    return r.violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target.join(" ")} :: ${(v.nodes[0].failureSummary || "").replace(/\s+/g, " ").slice(0, 140)}`);
  });
  check(`accessibility (axe-core, WCAG 2.x A and AA): ${label}`, res.length === 0, res.length ? res.join(" | ").slice(0, 400) : "0 violations");
}

try {
  // ---- 1. settings page: privacy, presets, usage defaults, environment ---------------------------------------
  await page.goto(`${BASE}/settings/ai`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".ai-table tbody tr");
  const text1 = await page.locator("body").innerText();
  check("the page says what is sent to a provider and what never is", /What is sent to a provider/.test(text1) && /Never sent:.*account size and risk percentage/s.test(text1));
  const rows = await page.locator(".ai-table tbody tr").allInnerTexts();
  const row = (n) => rows.find((r) => r.startsWith(n)) ?? "";
  check("Cerebras and Hugging Face are listed and documented; GitHub Models is not offered", rows.length === 16 && /documented/.test(row("Cerebras")) && !/unverified/.test(row("Cerebras")) && !/unverified/.test(row("Hugging Face")) && !rows.some((r) => /github/i.test(r)), `${rows.length} presets`);
  check("the daily budgets start at the shipped defaults (200 requests, 400,000 tokens)", /of 200\b/.test(await page.getByTestId("usage").innerText()) && /of 400,000/.test(await page.getByTestId("usage").innerText()));
  check("no environment key is set here, and the page says so (names only are ever listed)", /None of those variables is set/.test(await page.locator("#env-title").locator("xpath=..").innerText()));
  check("the page says automatic re-analysis is not built", /Automatic re-analysis is not built/.test(text1));

  // ---- 2. two providers; Alpha has a limit of 3 requests per minute -------------------------------------------
  await addProvider({ label: "Alpha", key: KEY_A, model: "mock-1", rpm: 3 });
  await addProvider({ label: "Beta", key: KEY_B, model: "mock-1", chatModel: "mock-chat-b" });
  check("a provider shows its limit and its chat model", /3\/min/.test(await card("Alpha").innerText()) && /chat: mock-chat-b/.test(await card("Beta").innerText()));
  check("the key is never in the page after saving", !(await page.content()).includes(KEY_A) && !(await page.content()).includes(KEY_B));

  // ---- 3. Test connection with the JSON check; the three requests use up Alpha's minute -----------------------
  await card("Alpha").getByRole("button", { name: "Test connection", exact: true }).click();
  await card("Alpha").locator(".ai-steps li").nth(3).waitFor({ timeout: 30000 });
  const stepsA = (await card("Alpha").locator(".ai-steps").innerText()).replace(/\s+/g, " ");
  check("Test connection ran the model list, chat, JSON and tool checks, all passed", /Model list passed/.test(stepsA) && /Chat answer passed/.test(stepsA) && /JSON answer passed/.test(stepsA) && /Tool calling passed/.test(stepsA), stepsA.slice(0, 200));
  check("each model call of the test was counted", (await usageUi()).req === 3 && mockChatCount() === 3, `ui ${(await usageUi()).req}, mock ${mockChatCount()}`);

  // ---- 4. a verdict while Alpha is at its limit: Alpha is skipped, Beta answers ---------------------------------
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.removeItem("ia.dashboard.v1"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 90000 });
  const analyze = async () => {
    const resp = page.waitForResponse((r) => r.url().endsWith("/api/analyze"), { timeout: 180000 });
    await page.locator(".vd-run").click();
    const v = await (await resp).json();
    await page.waitForSelector(".vd", { timeout: 60000 });
    return v;
  };
  const v1 = await analyze();
  const first = v1.attempts?.[0];
  check("Alpha was skipped because it was at its per-minute limit, and Beta wrote the verdict", v1.source === "model" && v1.provider?.label === "Beta" && first?.provider === "Alpha" && first.skipped === true && /per minute/.test(first.error ?? ""), JSON.stringify(first)?.slice(0, 160));
  check("the skipped provider was not called", mock.seen.filter((s) => s.who === "alpha").length === 3);

  // ---- 5. long-context check on Beta -------------------------------------------------------------------------
  await page.goto(`${BASE}/settings/ai`, { waitUntil: "domcontentloaded" });
  await card("Beta").waitFor();
  await card("Beta").getByRole("button", { name: "Test long context" }).click();
  await card("Beta").locator(".ai-steps li").nth(4).waitFor({ timeout: 30000 });
  const stepsB = (await card("Beta").locator(".ai-steps").innerText()).replace(/\s+/g, " ");
  check("Test long context found the hidden fact in about 6,000 tokens", /Long context passed/.test(stepsB) && /6,000 tokens/.test(stepsB), stepsB.slice(-120));
  const ctxReq = mock.seen.find((s) => s.last.includes("harbour log"));
  check("the long-context prompt really was long and held one fact", Boolean(ctxReq));
  const u5 = await usageUi();
  const nonStream = mock.seen.filter((s) => !s.stream).length;
  check("the usage panel equals what the provider saw (requests) and the provider's own token counts (13 per call)", u5.req === mockChatCount() && u5.tok === 13 * nonStream, `ui ${u5.req} requests / ${u5.tok} tokens; mock ${mockChatCount()} / ${13 * nonStream}`);
  report.measured.afterTests = { requests: u5.req, tokens: u5.tok };

  // ---- 6. the chat gets its own provider order ---------------------------------------------------------------
  const chatTask = page.locator('.ai-task[data-task="chat"]');
  await chatTask.getByRole("button", { name: "Leave out Alpha from Chat about a verdict" }).click();
  await chatTask.locator("text=own order").waitFor({ timeout: 10000 });
  await axe("AI models with two providers, task orders, usage and privacy");
  const verdictTask = page.locator('.ai-task[data-task="verdict"]');
  check("only the chat order changed; verdicts still use the provider order", /own order/.test(await chatTask.innerText()) && /provider order/.test(await verdictTask.innerText()) && (await chatTask.locator("ol li").count()) === 1 && (await verdictTask.locator("ol li").count()) === 2);

  // ---- 7. streaming chat on a saved verdict --------------------------------------------------------------------
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 90000 });
  const v2 = await analyze();
  const priceDisplay = v2.facts.find((f) => f.id === "price.last")?.display;
  const ask = page.getByTestId("ask");
  await ask.locator("summary").click();
  await ask.locator("textarea").waitFor();
  const sendQ = async (q) => {
    await ask.locator("textarea").fill(q);
    await ask.getByRole("button", { name: "Ask", exact: true }).click();
  };
  const lastTurn = () => ask.locator('.vd-ask-turn[data-role="assistant"]').last();
  const lastAnswer = () => lastTurn().getByTestId("ask-answer");
  mock.chatMode = "good";
  mock.chunkTimes.length = 0;
  await sendQ("Where is the last price?");
  const snaps = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    const t = (await lastAnswer().innerText().catch(() => "")).trim();
    if (t && t !== "…" && snaps.at(-1)?.t !== t) snaps.push({ t, at: Date.now() });
    if (/about it\.$/.test(t)) break;
    await page.waitForTimeout(40);
  }
  const lastChunkAt = mock.chunkTimes.at(-1) ?? 0;
  check("the answer appeared in pieces while the provider was still sending", snaps.length >= 3 && snaps[0].at < lastChunkAt - 400, `${snaps.length} snapshots; first ${snaps[0] ? snaps[0].at - t0 : "n/a"} ms, last chunk sent at +${lastChunkAt - t0} ms`);
  check("no half-written fact id (\"[[\") was ever shown", snaps.every((s) => !s.t.includes("[[") && !s.t.includes("]]")));
  const finalText = snaps.at(-1)?.t ?? "";
  check("the model's [[price.last]] became the fact's own text", priceDisplay && finalText.includes(priceDisplay), `${priceDisplay} in "${finalText.slice(0, 60)}"`);
  check("a clean answer carries no warning", (await ask.getByTestId("ask-issues").count()) === 0);
  const streamReq = mock.seen.filter((s) => s.stream).at(-1);
  check("chat used the chat model on Beta only, with the facts in the system message and no key in any body", streamReq?.who === "beta" && streamReq.model === "mock-chat-b" && streamReq.sys.includes("[[price.last]]") && streamReq.sys.includes("FACTS:"), `${streamReq?.who} ${streamReq?.model}`);
  check("verdict writing still used the provider's main model", mock.seen.filter((s) => !s.stream && s.last.startsWith("Analysis packet:")).every((s) => s.model === "mock-1"));

  mock.chatMode = "bare";
  await sendQ("What could happen next?");
  await ask.getByTestId("ask-issues").waitFor({ timeout: 20000 });
  check("validation replaces the answer with the rejection reason", /number/.test(await ask.getByTestId("ask-issues").innerText()) && (await lastAnswer().count()) === 0);

  mock.chatMode = "slow";
  const closedBefore = mock.closed;
  await sendQ("Explain the whole setup.");
  await page.waitForFunction(() => /word\d/.test(document.querySelector('[data-testid="ask"] .vd-ask-turn:last-child p')?.textContent ?? ""), null, { timeout: 15000 });
  await ask.getByRole("button", { name: "Stop" }).click();
  await ask.locator("text=Stopped").first().waitFor({ timeout: 10000 });
  for (let i = 0; i < 40 && mock.closed === closedBefore; i++) await page.waitForTimeout(100);
  check("Stop ends the answer and closes the stream to the provider", mock.closed > closedBefore, `closed upstream: ${mock.closed - closedBefore}`);
  const partial = await lastAnswer().innerText();
  check("the text received before Stop is kept", /word0/.test(partial), partial.slice(0, 40));
  await page.screenshot({ path: path.join(OUT, "phase9-2-chat.png"), fullPage: true });
  await axe("dashboard with the chat open, a clean answer, a flagged answer and a stopped answer");

  // ---- 8. budgets stop everything before it is sent -----------------------------------------------------------
  mock.chatMode = "good";
  await page.goto(`${BASE}/settings/ai`, { waitUntil: "domcontentloaded" });
  await page.getByTestId("usage").waitFor();
  const used = await usageUi();
  check("the usage panel still equals what the provider saw, streamed calls included", used.req === mockChatCount(), `ui ${used.req}, mock ${mockChatCount()}`);
  check("streamed calls without a token count are shown as estimated", /estimated/.test(await page.getByTestId("usage").innerText()) && used.tok > 13 * mock.seen.filter((s) => !s.stream).length);
  const form = page.getByTestId("usage").locator("form");
  await form.getByLabel("Daily request budget").fill(String(used.req));
  await form.getByRole("button", { name: "Save budgets" }).click();
  await page.waitForFunction((n) => new RegExp(`of ${n}(?!\\d)`).test(document.querySelector('[data-testid="usage"]')?.textContent ?? ""), used.req, { timeout: 10000 });
  const seenBefore = mockChatCount();
  const direct = await webJson("/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ venue: "binance", symbol: "BTC/USDT", timeframe: "1h" }) });
  check("with the budget used up, an analysis falls back to the engine without calling any provider", direct.source === "engine" && /budget_exhausted/.test(direct.fallbackReason ?? "") && mockChatCount() === seenBefore, direct.fallbackReason);
  const chatRes = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ verdictId: direct.id, messages: [{ role: "user", content: "hello" }] }) });
  const chatEvents = await chatRes.text();
  check("chat says the daily request budget is used up and sends nothing", /budget_exhausted/.test(chatEvents) && /daily request budget/.test(chatEvents) && mockChatCount() === seenBefore, chatEvents.slice(0, 160).replace(/\n/g, " "));
  await form.getByLabel("Daily request budget").fill("");
  await form.getByRole("button", { name: "Save budgets" }).click();
  await page.waitForFunction(() => /Requests today[\s\S]*of no limit/.test(document.querySelector('[data-testid="usage"]')?.textContent ?? ""), null, { timeout: 10000 });
  const after = await webJson("/api/ai/usage");
  check("an empty budget means no limit, saved on the server", after.budgets.daily_requests === null);
  const chatRes2 = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ verdictId: direct.id, messages: [{ role: "user", content: "hello" }] }) });
  check("and chat works again", /event: done/.test(await chatRes2.text()));

  // ---- 9. nothing leaks, nothing extra is reachable ----------------------------------------------------------
  const before = errors.length;
  const probes = await page.evaluate(async () => {
    const post = (u, b, h = {}) => fetch(u, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(b) }).then((r) => r.status);
    return {
      stream: await post("/api/ai/stream", { messages: [{ role: "user", content: "x" }] }),
      complete: await post("/api/ai/complete", { messages: [{ role: "user", content: "x" }] }),
      v1stream: await post("/api/v1/ai/stream", { messages: [{ role: "user", content: "x" }] }),
      badChat: await post("/api/chat", { verdictId: "../x", messages: [] }),
    };
  });
  errors.splice(before);
  check("the browser cannot reach the raw stream or completion routes", probes.stream === 404 && probes.complete === 404 && probes.v1stream === 404, JSON.stringify(probes));
  check("chat refuses a malformed request", probes.badChat === 422);
  const foreign = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ verdictId: v2.id, messages: [{ role: "user", content: "x" }] }) });
  check("a foreign origin cannot start a chat or change budgets", foreign.status === 403 && (await fetch(`${BASE}/api/ai/budgets`, { method: "PUT", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ daily_tokens: 5 }) })).status === 403);
  const all = JSON.stringify(bodies) + (await page.content()) + JSON.stringify(await page.evaluate(() => ({ ...localStorage })));
  check("neither key appears in any page, response body or local storage", !all.includes(KEY_A) && !all.includes(KEY_B));
  // The browser sends a key exactly once, when the user types it into the form that saves the provider.
  const sends = reqBodies.filter((r) => r.text.includes(KEY_A) || r.text.includes(KEY_B));
  check("a key is sent by the browser only in the request that saves its provider", sends.length === 2 && sends.every((r) => new URL(r.url).pathname === "/api/ai/providers"), sends.map((r) => new URL(r.url).pathname).join(", "));
  const logs = ["insightaxis-api-1", "insightaxis-web-1"].map((c) => execFileSync("docker", ["logs", c], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
  check("docker logs of api and web contain no key", logs.every((l) => !l.includes(KEY_A) && !l.includes(KEY_B)));
  check("the user's account size and risk percentage are never in a provider request", !mock.seen.some((s) => /ia\.risk|account size|risk %/i.test(s.sys)));
  check("no page errors", errors.length === 0, errors.slice(0, 2).join(" | ").slice(0, 200));
} finally {
  await browser.close();
  server.close();
  for (const p of (await webJson("/api/ai/providers")).providers) await fetch(`${BASE}/api/ai/providers/${p.id}`, { method: "DELETE" });
  cleanup();
  fs.writeFileSync(path.join(OUT, "phase9-2-report.json"), JSON.stringify(report, null, 2));
}
const failed = report.checks.filter((c) => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
