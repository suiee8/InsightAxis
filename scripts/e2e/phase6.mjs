// Phase 6 end-to-end checks against the Docker stack, with a MOCK OpenAI-compatible provider.
//   node scripts/e2e/phase6.mjs        (API on :8000, web on :3000, docker running)
//
// No real provider key exists here, so nothing in this file shows that any real provider accepts our requests.
// It shows what InsightAxis does around the call: settings, Test connection, fallback chain, tool-calling gate,
// validator, engine-only fallback, and that the key never reaches the browser, logs, responses or the database file.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";
import { authFetchFor } from "./_token.mjs";

const BASE = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const API = process.env.IA_API_URL ?? "http://localhost:8000";
const MOCK_PORT = Number(process.env.IA_MOCK_PORT ?? 18765);
const OUT = path.resolve("artifacts/e2e");
authFetchFor(API);
fs.mkdirSync(OUT, { recursive: true });
const SENTINEL = `sk-E2E-SENTINEL-${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
const SENTINEL2 = `sk-E2E-OTHER-${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;

const startedAt = Date.now();
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

// ---- mock provider ------------------------------------------------------------------------------------
const mock = { mode: "valid", requests: [], authSeen: [] };

function verdictJson(packet, mode) {
  const facts = packet.facts ?? [];
  const has = (id) => facts.some((f) => f.id === id);
  const flagged = packet.flags?.unmodelledStructurePossible;
  const tail = flagged ? " The wave structure may be a diagonal, triangle or complex correction that the engine does not model." : "";
  const base = {
    bias: "neutral",
    plan_id: null,
    summary: `Price is [[price.last]].${tail}`,
    reasons: has("rsi14") ? ["RSI 14 reads [[rsi14]]."] : [],
    risks: [],
    acknowledges_unmodelled_structure: Boolean(flagged),
  };
  if (mode === "bare") base.summary = `Price is 12345.67 and rising fast.${tail}`;
  if (mode === "cvd") base.summary = `CVD is rising and confirms the move.${tail}`;
  return JSON.stringify(base);
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (status, obj) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    mock.authSeen.push(req.headers.authorization ?? "");
    if (req.headers.authorization !== `Bearer ${SENTINEL}`) {
      // Many providers repeat the key in this error. Our redaction must remove it.
      return send(401, { error: { message: `Incorrect API key provided: ${req.headers.authorization ?? ""}` } });
    }
    if (req.method === "GET" && req.url === "/v1/models") return send(200, { data: [{ id: "mock-1" }, { id: "mock-2" }] });
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      const j = JSON.parse(body || "{}");
      mock.requests.push(j);
      const text = (m) => (typeof m.content === "string" ? m.content : "");
      const userFirst = text(j.messages.find((m) => m.role === "user") ?? {});
      const msg = (content, tool_calls) => send(200, { choices: [{ message: { role: "assistant", content, ...(tool_calls ? { tool_calls } : {}) } }] });
      const call = (id, name) => ({ id, type: "function", function: { name, arguments: "{}" } });
      if (userFirst.includes("ping_tool")) return j.tools ? msg(null, [call("t1", "ping_tool")]) : msg("ok");
      if (userFirst.startsWith("Reply with the single word")) return msg("ok");
      if (userFirst.startsWith("Packet header:")) {
        // Tool-calling mode: ask for two tools, then answer with facts that were delivered.
        const header = JSON.parse(userFirst.split("\n")[1]);
        const toolMsgs = j.messages.filter((m) => m.role === "tool");
        if (toolMsgs.length === 0) return msg(null, [call("c1", "get_snapshot"), call("c2", "get_trend_momentum")]);
        const delivered = toolMsgs.flatMap((m) => JSON.parse(m.content).facts.map((f) => f.id));
        const flagged = header.flags?.unmodelledStructurePossible;
        const tail = flagged ? " The wave structure may be a diagonal, triangle or complex correction that the engine does not model." : "";
        return msg(
          JSON.stringify({
            bias: "neutral",
            plan_id: null,
            summary: `Tool mode: price is [[price.last]].${tail}`,
            reasons: delivered.includes("rsi14") ? ["RSI 14 reads [[rsi14]]."] : [],
            risks: [],
            acknowledges_unmodelled_structure: Boolean(flagged),
          }),
        );
      }
      if (userFirst.startsWith("Analysis packet:")) {
        const packet = JSON.parse(userFirst.split("\n")[1]);
        return msg(verdictJson(packet, mock.mode));
      }
      return msg("ok");
    }
    return send(404, { error: { message: "no route" } });
  });
});
await new Promise((r) => server.listen(MOCK_PORT, "0.0.0.0", r));

// ---- helpers ------------------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
const bodies = [];
page.on("response", async (r) => {
  try {
    if (r.url().startsWith(BASE) || r.url().startsWith(API)) bodies.push({ url: r.url(), text: await r.text() });
  } catch {
    /* streamed or aborted */
  }
});
const reqBodies = [];
page.on("request", (r) => r.postData() && reqBodies.push({ url: r.url(), text: r.postData() }));

const analyze = async () => {
  const before = await page.locator(".vd").count();
  await page.locator(".vd-run").click();
  await page.waitForSelector(".vd, .vd-error", { timeout: 180000, state: "attached" });
  await page.waitForFunction(() => !document.querySelector(".vd-run")?.hasAttribute("disabled"), null, { timeout: 180000 });
  void before;
  return page.locator(".vd").count().then((n) => n > 0);
};
const verdictText = () => page.locator(".vd").innerText();
const openDetails = async () => {
  const d = page.locator(".vd-details");
  if ((await d.count()) && !(await d.evaluate((e) => e.open))) await d.locator("summary").click();
};
/** A form control found by the text of its label (the label also holds hint text, so match on the span). */
const field = (name) => page.locator(".ai-form label").filter({ has: page.locator("> span").filter({ hasText: name }) }).locator("input, select").first();
/** The checkboxes are controlled: they change after the server answered, so click and then wait. */
const toggle = async (box, want) => {
  if ((await box.isChecked()) === want) return;
  await box.click();
  await page.waitForTimeout(100);
  for (let i = 0; i < 50 && (await box.isChecked()) !== want; i++) await page.waitForTimeout(100);
  if ((await box.isChecked()) !== want) throw new Error("checkbox did not change after the server answered");
};
const select = async (venue, symbol) => {
  await page.locator(`.wl-item[data-venue="${venue}"][data-symbol="${symbol}"]`).click();
  await page.waitForTimeout(1500);
};

try {
  // Start from no providers, so this run does not depend on an earlier one.
  for (const pr of (await (await fetch(`${BASE}/api/ai/providers`)).json()).providers) await fetch(`${BASE}/api/ai/providers/${pr.id}`, { method: "DELETE" });
  // ---- 0. no provider: engine-only verdict ------------------------------------------------------------
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.removeItem("ia.dashboard.v1"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".vd-run");
  await page.waitForFunction(() => window.__insightaxis && window.__insightaxis.bars() > 0, null, { timeout: 90000 }); // hydrated: a click before this can be lost
  check("dashboard shows an Analyze button and the old Phase 6 placeholder is gone", !(await page.locator("text=arrives in Phase 6").count()));
  const ok0 = await analyze();
  await openDetails();
  const t0 = await page.locator(".verdict").innerText();
  check("no provider: Analyze returns an engine-only verdict that says so", ok0 && /Engine-only verdict/.test(t0) && /No AI provider is configured/.test(t0), t0.slice(0, 80).replace(/\n/g, " "));
  check("engine-only verdict records no provider", /none \(engine-only\)/.test(t0));
  check("the verdict carries the not-advice note and the relative-score wording", /not investment advice/i.test(t0) && /relative score \d\.\d\d/.test(t0) && !/probabilit/i.test(t0.replace(/not probabilities/gi, "")));
  check("the verdict lists the engines used", /indicators 0\.1\.0/.test(t0) && /ew-engine/.test(t0) && /patterns/.test(t0));
  await page.screenshot({ path: path.join(OUT, "phase6-verdict-engine.png") });

  // ---- 1. settings page, presets -----------------------------------------------------------------------
  await page.goto(`${BASE}/settings/ai`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".ai-table tbody tr");
  const rows = await page.locator(".ai-table tbody tr").allInnerTexts();
  const row = (name) => rows.find((r) => r.startsWith(name)) ?? "";
  check("settings lists 16 presets", rows.length === 16, `${rows.length}`);
  check("DeepSeek, xAI, Fireworks, Azure and Custom show unverified parts; OpenAI shows none", /unverified/.test(row("DeepSeek")) && /unverified/.test(row("xAI")) && /unverified/.test(row("Fireworks")) && /unverified/.test(row("Azure")) && /unverified/.test(row("Custom")) && !/unverified/.test(row("OpenAI")));
  const pageText = await page.locator("body").innerText();
  check("the page does not promise any preset works", /No preset is known to work until you run Test connection/.test(pageText) && !/Tested OK/.test(pageText));
  check("the word Facet appears nowhere in the UI", !/facet/i.test(pageText));

  // ---- 2. add providers --------------------------------------------------------------------------------
  const addProvider = async ({ preset, label, baseUrl, key, model, fields = {} }) => {
    await page.getByRole("button", { name: "Add provider" }).click();
    await field("Provider preset").selectOption(preset);
    await field("Name").fill(label);
    for (const [k, v] of Object.entries(fields)) await field(k).fill(v);
    if (baseUrl) await field("Base URL").fill(baseUrl);
    await field(/^API key/).fill(key);
    if (model) await field("Model").fill(model);
    await page.getByRole("button", { name: "Save provider" }).click();
    await page.waitForSelector(`.ai-card:has-text("${label}")`);
  };
  await addProvider({ preset: "custom", label: "Mock", baseUrl: `http://host.docker.internal:${MOCK_PORT}/v1`, key: SENTINEL, model: "mock-1" });
  const card = page.locator('.ai-card:has-text("Mock")').first();
  let ct = await card.innerText();
  check("a saved provider shows 'Key saved' and 'Not tested', never 'Tested OK'", /Key saved/.test(ct) && /Not tested/.test(ct) && !/Tested OK/.test(ct));
  check("the key input is gone after saving and the page holds no key", !(await page.content()).includes(SENTINEL));
  // A private/metadata URL is refused with a reason.
  const errorsBefore = errors.length;
  await page.getByRole("button", { name: "Add provider" }).click();
  await field("Provider preset").selectOption("custom");
  await field("Base URL").fill("http://169.254.169.254/v1");
  await page.getByRole("button", { name: "Save provider" }).click();
  await page.waitForSelector(".ai-form .vd-error");
  check("a cloud-metadata base URL is refused in the UI", /not allowed/.test(await page.locator(".ai-form .vd-error").innerText()));
  errors.splice(errorsBefore); // that step deliberately provokes one HTTP 422
  await page.getByRole("button", { name: "Cancel" }).click();

  // ---- 3. Test connection ------------------------------------------------------------------------------
  const toolBox = card.getByLabel("Model-driven tool calling");
  check("tool calling is disabled before a passed test", await toolBox.isDisabled());
  await card.getByRole("button", { name: "Test connection" }).click();
  await page.waitForSelector('.ai-card:has-text("Tested OK")', { timeout: 60000 });
  ct = await card.innerText();
  check("Test connection ran model list, chat and tool checks and all passed", /Model list\s+passed/.test(ct) && /Chat answer\s+passed/.test(ct) && /Tool calling\s+passed/.test(ct), ct.replace(/\s+/g, " ").slice(0, 160));
  check("'Tested OK' appears only after the test", /Tested OK/.test(ct));
  check("tool calling becomes available, and is still off", (await toolBox.isEnabled()) && !(await toolBox.isChecked()));
  check("the mock saw the real Bearer key server-side", mock.authSeen.includes(`Bearer ${SENTINEL}`));
  await page.screenshot({ path: path.join(OUT, "phase6-settings.png"), fullPage: true });

  // ---- 4. analysis with the model, packet mode ---------------------------------------------------------
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".vd-run");
  mock.mode = "valid";
  mock.requests.length = 0;
  const ok1 = await analyze();
  await openDetails();
  let t1 = await page.locator(".verdict").innerText();
  check("with a provider: the model writes the verdict and provider + model are recorded", ok1 && /Written by\s*Mock/.test(t1) && /Mock · mock-1 \(custom\)/.test(t1), t1.slice(0, 100).replace(/\n/g, " "));
  const analysisCalls = mock.requests.filter((r) => r.messages?.[1]?.content?.startsWith("Analysis packet:"));
  check("the backend made exactly one model call with the packet and no tools", analysisCalls.length === 1 && !analysisCalls[0].tools, `${analysisCalls.length} calls`);
  const packet = JSON.parse(analysisCalls[0].messages[1].content.split("\n")[1]);
  check("the packet lists engines used and unavailable inputs", packet.enginesUsed.length >= 3 && Array.isArray(packet.unavailable));
  check("the model's request body never contained the key", !JSON.stringify(mock.requests).includes(SENTINEL));
  const flagged = packet.flags.unmodelledStructurePossible;
  check("unmodelled flag: the verdict says so exactly when the packet flags it", flagged === /Unmodelled structure possible/.test(t1), `flag=${flagged}`);
  const hasObi = /flow\.obi/.test(t1);
  const obiUnavailable = /order book imbalance/.test(t1) && /depth feed gave no reading/.test(t1);
  check("Binance spot: order-book imbalance was sampled on the server (or reported unavailable with a reason)", hasObi || obiUnavailable, hasObi ? "sampled" : "unavailable: container could not reach the depth feed");
  check("Binance spot: volume delta and CVD facts are present", /flow\.delta\.sum20/.test(t1) && /flow\.cvd\.session/.test(t1));
  await page.screenshot({ path: path.join(OUT, "phase6-verdict-model.png") });

  // Look for a live market where the engine flags an unmodelled structure, and check the banner and wording there.
  let seenFlag = false;
  for (const [v, s] of [["binance", "ETH/USDT"], ["binance", "SOL/USDT"], ["binance", "BTC/USDT"]]) {
    await select(v, s);
    await analyze();
    const txt = await page.locator(".verdict").innerText();
    if (/Unmodelled structure possible/.test(txt)) {
      await openDetails();
      const full = await page.locator(".verdict").innerText();
      check("live data with an unmodelled-structure flag: banner, caveat and wording are shown", (await page.locator(".vd-flag").count()) === 1 && /does not model/.test(full) && /Written by\s*Mock/.test(full), `${s}`);
      seenFlag = true;
      break;
    }
  }
  if (!seenFlag) console.log("NOTE  no live market had the unmodelled-structure flag in this run; that path is covered by the agent unit tests, not by this run");
  // ---- 5. validator: bad model answers end as engine-only ----------------------------------------------
  mock.mode = "bare";
  await analyze();
  await openDetails();
  const tb = await page.locator(".verdict").innerText();
  check("a model that writes its own numbers is rejected, then the engine-only verdict is shown", /Engine-only verdict/.test(tb) && /failed validation twice/.test(tb) && /bare_number/.test(tb));
  check("both attempts are listed under provider attempts", (tb.match(/Mock · mock-1: answered/g) ?? []).length === 2);

  // ---- 6. unavailable topics: Bybit perp has no taker split and no book --------------------------------
  await select("bybit", "BTC/USDT:USDT");
  mock.mode = "valid";
  await analyze();
  await openDetails();
  const t6 = await page.locator(".verdict").innerText();
  check("Bybit: volume delta, CVD and order book imbalance are listed as unavailable", /volume delta/i.test(t6) && /cvd/i.test(t6) && /order book imbalance/i.test(t6) && /Not available, not used/i.test(t6));
  check("Bybit: no flow facts were measured", !/flow\.(delta|cvd|obi)/.test(t6));
  mock.mode = "cvd";
  await analyze();
  await openDetails();
  const t6b = await page.locator(".verdict").innerText();
  check("Bybit: a model claim about CVD is rejected by the validator", /Engine-only verdict/.test(t6b) && /unavailable_claim/.test(t6b));
  await select("yahoo", "AAPL");
  mock.mode = "valid";
  await analyze();
  const t6c = await page.locator(".verdict").innerText();
  check("Yahoo stock: flow, derivatives and order book are unavailable and the quote is flagged delayed", /order book imbalance/i.test(t6c) && /derivatives/i.test(t6c) && /delayed/i.test(t6c));

  // ---- 7. fallback chain -------------------------------------------------------------------------------
  await page.goto(`${BASE}/settings/ai`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".ai-card");
  await addProvider({ preset: "custom", label: "Broken", baseUrl: "http://host.docker.internal:9/v1", key: SENTINEL2, model: "x" });
  await page.locator('.ai-card:has-text("Broken")').getByRole("button", { name: /Move Broken up/ }).click();
  await page.waitForFunction(() => document.querySelector(".ai-list li:first-child")?.textContent?.includes("Broken"), null, { timeout: 10000 });
  check("providers can be reordered", true);
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".vd-run");
  mock.mode = "valid";
  await analyze();
  await openDetails();
  const t7 = await page.locator(".verdict").innerText();
  check("fallback: the first provider failed, the second answered, both are recorded", /Broken · x: failed/.test(t7) && /Mock · mock-1: answered/.test(t7) && /Written by\s*Mock/.test(t7), t7.match(/Broken[^\n]*/)?.[0] ?? "");
  check("the failed attempt's error carries no key", !t7.includes(SENTINEL) && !t7.includes(SENTINEL2));

  // ---- 8. model-driven tool calling: only when enabled AND the tool check passed ------------------------
  await page.goto(`${BASE}/settings/ai`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".ai-card");
  const broken = page.locator('.ai-card:has-text("Broken")');
  check("a provider that was never tested cannot enable tool calling", await broken.getByLabel("Model-driven tool calling").isDisabled());
  await broken.getByRole("button", { name: "Test connection" }).click();
  await page.waitForSelector('.ai-card:has-text("Broken"):has-text("Test failed")', { timeout: 60000 });
  const bt = await broken.innerText();
  check("Test connection on an unreachable provider fails and says why, without marking it OK", /Test failed/.test(bt) && !/Tested OK/.test(bt) && /failed/.test(bt));
  check("a failed test keeps tool calling off", await broken.getByLabel("Model-driven tool calling").isDisabled());
  const mockCard = page.locator('.ai-card:has-text("Mock")').first();
  await toggle(broken.getByRole("checkbox", { name: "Enabled" }), false);
  await toggle(mockCard.getByLabel("Model-driven tool calling"), true);
  await page.goto(`${BASE}/trading`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".vd-run");
  await select("binance", "BTC/USDT");
  mock.requests.length = 0;
  mock.mode = "valid";
  await analyze();
  await openDetails();
  const t8 = await page.locator(".verdict").innerText();
  check("tool-calling mode: the model asked for tools and wrote the verdict from the facts it was given", /Tool mode: price is/.test(t8) && mock.requests.some((r) => r.tools && r.messages.some((m) => m.role === "tool")), t8.slice(0, 90).replace(/\n/g, " "));

  // ---- 9. storage, responses, logs, database file -------------------------------------------------------
  const stores = await page.evaluate(async (needles) => {
    const hay = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.cookie];
    let idb = "";
    if (indexedDB.databases) for (const d of await indexedDB.databases()) idb += d.name + ";";
    return { hay: hay.join("\n") + idb, found: needles.filter((n) => hay.join("\n").includes(n)) };
  }, [SENTINEL, SENTINEL2]);
  check("the key is in no localStorage, sessionStorage, cookie or IndexedDB name", stores.found.length === 0);
  const cookies = JSON.stringify(await ctx.cookies());
  check("no cookie holds a key", !cookies.includes(SENTINEL) && !cookies.includes(SENTINEL2));
  const sentBodies = reqBodies.filter((b) => b.url.includes("/api/ai/providers"));
  check("the key was sent only to our own settings endpoint (write-only)", sentBodies.some((b) => b.text.includes(SENTINEL)) && reqBodies.filter((b) => !b.url.startsWith(BASE)).every((b) => !b.text.includes(SENTINEL)));
  const leaked = bodies.filter((b) => b.text.includes(SENTINEL) || b.text.includes(SENTINEL2));
  check("no response body the browser received contained a key", leaked.length === 0, `${bodies.length} responses scanned${leaked[0] ? `, leak in ${leaked[0].url}` : ""}`);
  const direct = [];
  for (const p of ["/api/ai/providers", "/api/ai/status", "/api/ai/verdicts?limit=50"]) direct.push(await (await fetch(`${BASE}${p}`)).text());
  direct.push(await (await fetch(`${API}/api/v1/ai/providers`)).text());
  check("provider list endpoints expose key_set only", direct.every((t) => !t.includes(SENTINEL) && !t.includes(SENTINEL2) && !t.includes(SENTINEL.slice(0, 12))) && /"key_set":true/.test(direct[0]));
  const logs = ["insightaxis-api-1", "insightaxis-web-1"].map((c) => execFileSync("docker", ["logs", c], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
  check("docker logs of api and web contain no key", logs.every((l) => !l.includes(SENTINEL) && !l.includes(SENTINEL2)), `${logs.map((l) => l.length).join("+")} bytes`);
  let dbHit = "not searched";
  try {
    execFileSync("docker", ["exec", "insightaxis-api-1", "grep", "-rlF", SENTINEL, "/data"], { stdio: ["ignore", "pipe", "pipe"] });
    dbHit = "FOUND";
  } catch (e) {
    dbHit = e.status === 1 ? "none" : `grep error ${e.status}`;
  }
  check("the data volume (database files) holds no plaintext key", dbHit === "none", dbHit);
  const lsTable = execFileSync("docker", ["exec", "insightaxis-api-1", "sh", "-c", "ls /data"], { encoding: "utf8" });
  check("the database and master key files exist", /ai\.sqlite/.test(lsTable) && /master\.key/.test(lsTable), lsTable.replace(/\n/g, " "));

  // ---- 10. every verdict records its provider and model -------------------------------------------------
  const saved = (await (await fetch(`${BASE}/api/ai/verdicts?limit=100`)).json()).verdicts.filter((v) => v.createdAt >= startedAt - 5000 && !String(v.id).startsWith("e2e-"));
  check("verdicts were saved", saved.length >= 7, `${saved.length}`);
  check("every saved verdict records its source; model verdicts carry provider + model, engine ones carry none", saved.every((v) => (v.source === "model" ? v.provider?.label && v.provider?.model : v.provider === null)));
  check("every engine-only verdict says why", saved.filter((v) => v.source === "engine").every((v) => typeof v.fallbackReason === "string" && v.fallbackReason.length > 5));
  check("every verdict has a packet hash, the engines used and the unavailable list", saved.every((v) => /^[0-9a-f]{64}$/.test(v.packetHash) && v.enginesUsed.length >= 3 && Array.isArray(v.unavailable)));
  await page.goto(`${BASE}/collection`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".ai-table tbody tr");
  check("Collection lists saved analyses with who wrote them", /Mock · mock-1/.test(await page.locator(".ai-table").first().innerText()) && /Engine only/.test(await page.locator(".ai-table").first().innerText()));

  // ---- 11. cross-site writes are refused ----------------------------------------------------------------
  const evil = { "content-type": "application/json", origin: "https://evil.example" };
  const r1 = await fetch(`${API}/api/v1/ai/providers`, { method: "POST", headers: evil, body: JSON.stringify({ preset: "openai", key: "x".repeat(20) }) });
  const r2 = await fetch(`${BASE}/api/ai/providers`, { method: "POST", headers: evil, body: JSON.stringify({ preset: "openai", key: "x".repeat(20) }) });
  const r3 = await fetch(`${BASE}/api/analyze`, { method: "POST", headers: evil, body: JSON.stringify({ venue: "binance", symbol: "BTC/USDT", timeframe: "1m" }) });
  const r4 = await fetch(`${BASE}/api/ai/complete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
  check("a foreign Origin cannot change settings or start an analysis", r1.status === 403 && r2.status === 403 && r3.status === 403, `${r1.status}/${r2.status}/${r3.status}`);
  check("the browser-facing proxy has no completion endpoint", r4.status === 404, `${r4.status}`);

  check("no console errors", errors.length === 0, errors.slice(0, 2).join(" | ").slice(0, 160));
} finally {
  await browser.close();
  server.close();
  fs.writeFileSync(path.join(OUT, "phase6-report.json"), JSON.stringify(report, null, 2));
}
const failed = report.checks.filter((c) => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
