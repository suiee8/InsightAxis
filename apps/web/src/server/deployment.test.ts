import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { checkDeploymentKeys } from "./deployment";

it("binds a different transport nonce to each render and rejects a supplied nonce",async()=>{
  vi.stubEnv("APP_MODE","private-host");
  try {
    const render=()=>proxy(new NextRequest("https://localhost/signin",{headers:{"x-nonce":"untrusted"}}));
    const first=await render();
    const nonce=first.headers.get("x-middleware-request-x-nonce");
    expect(nonce).toMatch(/^[a-f0-9]{32}$/);
    const policy=first.headers.get("content-security-policy");
    expect(policy).toContain("'nonce-"+nonce+"'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("script-src-attr 'none'");
    expect((await render()).headers.get("content-security-policy")).not.toEqual(policy);
  } finally { vi.unstubAllEnvs(); }
});

it("refuses missing, reused and patterned production keys",()=>{
  const random=()=>crypto.randomUUID()+crypto.randomUUID();
  const key=random();
  expect(()=>checkDeploymentKeys(key,random(),random())).not.toThrow();
  for(const other of [null,key,"x".repeat(40),"0123456789abcdef".repeat(4)])
    expect(()=>checkDeploymentKeys(key,other,random())).toThrow();
});
