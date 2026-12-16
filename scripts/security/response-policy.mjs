// Read-only checks against the disposable local Compose listener.
import assert from "node:assert/strict";

const port = process.argv[2] ?? "3000";
assert.match(port, /^[0-9]{1,5}$/);
const base = "http://127.0.0.1:" + port;
const marker = "unknown-market-fixture";
const routes = ["/", "/trading", "/planner", "/signin", "/robots.txt", "/sitemap.xml",
  "/trading?market=" + marker, "/planner?market=" + marker];

for (const path of routes) {
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(base + path, {
      method, redirect: "error", signal: AbortSignal.timeout(30000),
    });
    const label = method + " " + path.split("?")[0];
    const metadata = path === "/robots.txt" || path === "/sitemap.xml";
    assert.ok(response.status === 200 || (metadata && response.status === 404), label);
    const policy = response.headers.get("content-security-policy") ?? "";
    assert.ok(policy.includes("frame-ancestors 'none'"), label);
    assert.ok(policy.includes("script-src 'nonce-"), label);
    assert.ok(response.headers.get("cache-control")?.includes("no-store"), label);
    assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin", label);
    assert.equal(response.headers.get("cross-origin-embedder-policy"), "require-corp", label);
    const html = await response.text();
    if (method === "GET" && path.includes("?")) {
      // Inspect rendered attributes only. Next can serialize search parameters in flight data.
      for (const tag of html.matchAll(/<[A-Za-z][^>]*>/g)) {
        assert.ok(!tag[0].includes(marker), label + " reflected a query marker into an attribute");
      }
    }
  }
}
console.log("Passed 16 page, metadata, cache and header checks");
