import { readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

it("every application API handler rejects a signed-out private request before invoking its service",async()=>{
  const folder=fileURLToPath(new URL("../app/",import.meta.url));
  const routes=readdirSync(folder,{recursive:true,encoding:"utf8"}).filter(name=>/[\\/]route\.[jt]s$/.test(name));
  let tested=0;
  vi.stubEnv("APP_MODE","private-host");
  vi.stubEnv("APP_ORIGIN","https://app.example.test");
  vi.stubEnv("AUTH_SECRET","test-fixture-for-private-origin-only");
  vi.stubEnv("GOOGLE_CLIENT_ID","fixture");
  vi.stubEnv("GOOGLE_CLIENT_SECRET","test-only-private-client");
  vi.stubEnv("ALLOWED_EMAILS","owner@example.test");
  try {
    for (const name of routes) {
      const path="/"+name.replaceAll("\\","/").replace(/\/route\.[jt]s$/,"");
      if (path==="/health" || path==="/auth/[action]") continue;
      expect(path.startsWith("/api/"),path).toBe(true);
      const mod=await import(pathToFileURL(join(folder,name)).href);
      for(const method of ["GET","HEAD","POST","PATCH","PUT","DELETE","OPTIONS"]) {
        if(typeof mod[method]!=="function") continue;
        const origin="https://app.example.test";
        const req=new NextRequest(origin+path.replace("[...path]","status"),{method,headers:{origin}});
        const res=await mod[method](req,{params:Promise.resolve({path:["status"]})});
        expect(res.status,method+" "+path).toBe(401);
        tested++;
      }
    }
    expect(tested).toBeGreaterThanOrEqual(18);
  } finally { vi.unstubAllEnvs(); }
});
