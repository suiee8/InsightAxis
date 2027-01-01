import { NextRequest } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import { CHART_MARKETS } from "./lib/markets";
import { proxy } from "./proxy";
import { generateStaticParams } from "./app/atlas/[slug]/page";

afterEach(() => { vi.unstubAllEnvs(); });

test("Atlas exposes every chart market, including perpetual contracts", async () => {
  vi.stubEnv("APP_MODE", "local");
  expect(generateStaticParams()).toEqual(CHART_MARKETS.map(({ id }) => ({ slug: id })));
  for (const { id } of CHART_MARKETS) {
    const response = await proxy(new NextRequest("http://localhost/atlas/" + id));
    expect(response.status).toBe(200);
    expect(response.headers.has("x-middleware-rewrite")).toBe(false);
  }
});

test("missing markets get a 404 before streaming begins", async () => {
  vi.stubEnv("APP_MODE", "local");
  const response = await proxy(new NextRequest("http://localhost/atlas/unknown-market"));
  expect(response.status).toBe(404);
  expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
});
