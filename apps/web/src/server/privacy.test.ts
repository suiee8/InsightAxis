import { expect, it, vi } from "vitest";
import { browserData, clearBrowser } from "../lib/privacy-storage";
import { GET } from "../app/health/route";

function storage() {
  const data = new Map([["ia.manual-journal.v1",'["note"]'],["ia.risk.v1","5"],["unrelated","private"]]);
  return {
    getItem: (name:string) => data.get(name) ?? null,
    removeItem: (name:string) => data.delete(name),
  } as unknown as Storage;
}

it("exports and removes only app-owned entries",()=>{
  const local=storage(),tab=storage();
  const result=browserData(local,tab);
  expect(result.saved).toEqual({"ia.manual-journal.v1":["note"],"ia.risk.v1":5});
  expect(result.tabRisk).toBe("5");
  clearBrowser(local,tab);
  expect(browserData(local,tab)).toEqual({saved:{},tabRisk:null});
  expect(local.getItem("unrelated")).toBe("private");
  expect(tab.getItem("unrelated")).toBe("private");
});

it("separates liveness from readiness during a backend failure",async()=>{
  vi.stubEnv("APP_MODE","local");
  vi.stubEnv("IA_API_TOKEN","synthetic-fixture-only-for-tests");
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("internal details")));
  try {
    const url="http://localhost/health";
    expect((await GET(new Request(url+"?live=1"))).status).toBe(200);
    const result=await GET(new Request(url));
    expect(result.status).toBe(503);
    expect(await result.text()).not.toContain("internal details");
    vi.stubEnv("APP_MODE","demo");
    expect((await GET(new Request(url))).status).toBe(200);
  } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
});
