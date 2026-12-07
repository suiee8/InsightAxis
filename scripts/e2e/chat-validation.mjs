// Focused browser check. Run against npm run dev with IA_BROWSER_PATH set for system Chromium.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.IA_WEB_URL ?? "http://127.0.0.1:3000");
const browser = await chromium.launch(process.env.IA_BROWSER_PATH
  ? { executablePath: process.env.IA_BROWSER_PATH }
  : { channel: process.env.IA_BROWSER === "chrome" ? "chrome" : "msedge" });

try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.routeWebSocket(/.*/, (ws) => {
    if (new URL(ws.url()).host === base.host) ws.connectToServer();
    else ws.close();
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort(),
  );
  const page = await context.newPage();
  await page.route("**/api/analyze", (route) => route.fulfill({ json: {
    id: "fixture-verdict", asOf: 1700000000000, symbol: "BTC/USDT", venue: "binance", timeframe: "1m",
    source: "engine", bias: "neutral", confidence: "low", confidenceScore: 20, summary: "Fixture verdict",
    evidence: { balance: 0, count: 0, bull: 0, bear: 0 }, validation: {}, flags: {},
    facts: [], reasons: [], risks: [], unavailable: [], caveats: [], attempts: [], enginesUsed: [],
  } }));
  await page.route("**/api/ai/status", (route) => route.fulfill({ json: { chains: { chat: [{}] } } }));
  await page.addInitScript(() => {
    const fetchFromServer = window.fetch.bind(window);
    window.chatRequests = [];
    window.fetch = (input, init) => {
      if (input !== "/api/chat") return fetchFromServer(input, init);
      window.chatRequests.push(JSON.parse(init.body));
      const send = (controller, event, data) =>
        controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          send(controller, "delta", { text: "Draft answer about this verdict." });
          window.finishChat = (issues) => {
            send(controller, "done", { issues });
            controller.close();
          };
        },
      }), { headers: { "content-type": "text/event-stream" } }));
    };
  });
  await page.goto(new URL("/trading", base).href, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.__insightaxis));
  const response = page.waitForResponse("**/api/analyze");
  await page.getByRole("button", { name: "Analyze", exact: true }).click();
  await response;
  const panel = page.getByTestId("ask");
  await panel.locator("summary").click();
  const ask = async (question) => {
    await panel.getByRole("textbox", { name: "Your question" }).fill(question);
    await panel.getByRole("button", { name: "Ask", exact: true }).click();
    const turn = panel.locator('[data-role="assistant"]').last();
    await turn.getByText("Draft answer about this verdict.", { exact: true }).waitFor();
    assert.equal(await turn.getByText("Unchecked answer", { exact: true }).isVisible(), true);
    return turn;
  };

  const rejected = await ask("Explain the bias.");
  await page.evaluate(() => window.finishChat([{ code: "bare_number", detail: "A number was written by the model." }]));
  await rejected.getByRole("alert").waitFor();
  assert.match(await rejected.getByRole("alert").innerText(), /Answer removed after validation failed.*A number was written by the model\./);
  assert.equal(await rejected.getByTestId("ask-answer").count(), 0);
  assert.equal(await rejected.getByTestId("ask-unchecked").count(), 0);

  const accepted = await ask("Explain the evidence.");
  const messages = await page.evaluate(() => window.chatRequests.at(-1).messages);
  assert.deepEqual(messages.map((message) => message.role), ["user", "user"]);
  await page.evaluate(() => window.finishChat([]));
  await accepted.getByTestId("ask-unchecked").waitFor({ state: "detached" });
  assert.equal(await accepted.getByTestId("ask-answer").innerText(), "Draft answer about this verdict.");
  assert.equal(await accepted.getByRole("alert").count(), 0);
  console.log("PASS chat validation marks streamed text unchecked, replaces rejected text, and retains valid answers.");
} finally {
  await browser.close();
}
