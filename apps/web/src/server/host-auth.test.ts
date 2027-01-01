import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetTokenCache } from "./token";
import { protect } from "./session";
import { proxy } from "../proxy";
import { finishLogin, privateConfig, readTicket, SESSION_COOKIE, setHostCookie, startLogin } from "./host-auth";
import { allowedV1 } from "./guard";

const handler=protect(async ()=>new Response("ok"));

beforeEach(() => {
  vi.stubEnv("APP_MODE","private-host");
  vi.stubEnv("APP_ORIGIN","https://app.example.test");
  vi.stubEnv("AUTH_SECRET","unit-test-only-key-with-more-than-thirty-two-characters");
  vi.stubEnv("GOOGLE_CLIENT_ID","test-client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET","test-oauth-client-only");
  vi.stubEnv("ALLOWED_EMAILS","allowed@example.test");
});
afterEach(() => { resetTokenCache(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("requires sign-in for pages and protected APIs, with strict origin on writes", async () => {
  for (const path of ["/","/trading","/atlas","/collection","/backtest","/data-health","/status","/planner","/about","/alerts","/settings/ai","/evidence"]) {
    expect((await proxy(new NextRequest("https://app.example.test"+path))).headers.get("location")).toBe("https://app.example.test/signin");
  }
  expect((await handler(new NextRequest("https://app.example.test/api/v1/quotes"))).status).toBe(401);
  expect((await handler(new NextRequest("https://app.example.test/api/ai/status"))).status).toBe(401);
  expect((await handler(new NextRequest("https://app.example.test/api/analyze",{ method:"POST",headers:{origin:"https://other.test"} }))).status).toBe(403);
  expect((await proxy(new NextRequest("https://app.example.test/health"))).status).toBe(200);
});

it("blocks demo mutations and keeps the public market route methods read-only", async () => {
  vi.stubEnv("APP_MODE","demo");
  for (const path of ["/api/phase12","/api/replay","/api/analyze","/api/v1/alerts/rules","/auth/signout"]) {
    expect((await handler(new NextRequest("https://app.example.test"+path,{method:"POST"}))).status).toBe(403);
  }
  for (const path of ["quotes","candles","instrument","symbols/search","heatmap","time"]) {
    expect(allowedV1(path,"GET")).toBe(true);
    expect(allowedV1(path,"POST")).toBe(false);
  }
});

it("binds signed Google claims to nonce, PKCE and the exact email allow-list", async () => {
  const config = privateConfig();
  const login = startLogin(config);
  const ticket = readTicket(login.ticket,config);
  if (ticket?.kind !== "login") throw Error("invalid challenge");
  expect(login.url.searchParams.get("code_challenge")).toBe(createHash("sha256").update(ticket.verifier).digest("base64url"));
  const { privateKey, publicKey } = generateKeyPairSync("rsa",{ modulusLength:2048 });
  let email = "blocked@example.test";
  let nonce = ticket.nonce;
  const provider = vi.fn(async (href: string | URL | Request, init?: RequestInit) => {
    if (href === "https://oauth2.googleapis.com/token") {
      expect((init?.body as URLSearchParams).get("code_verifier")).toBe(ticket.verifier);
      const iat = Math.floor(Date.now()/1000);
      const base = [ { alg:"RS256", kid:"abc" }, { iss:"https://accounts.google.com", aud:config.clientId,
        sub:"test-subject", email, email_verified:true, nonce, iat, exp:iat+300 } ].map(v=>Buffer.from(JSON.stringify(v)).toString("base64url")).join(".");
      return Response.json({id_token:base+"."+sign("RSA-SHA256",Buffer.from(base),privateKey).toString("base64url")});
    }
    return Response.json({keys:[{...publicKey.export({format:"jwk"}),kid:"abc",use:"sig",alg:"RS256"}]});
  });
  const callback = new URL(`https://app.example.test/auth/callback?code=one&state=${ticket.state}`);
  expect(await finishLogin(callback,login.ticket,config,provider)).toBeNull();
  email = "allowed@example.test";
  nonce = "wrong";
  expect(await finishLogin(callback,login.ticket,config,provider)).toBeNull();
  nonce = ticket.nonce;
  const session = await finishLogin(callback,login.ticket,config,provider);
  expect(session).toMatchObject({sub:"test-subject",email});
  const response = NextResponse.next();
  setHostCookie(response,SESSION_COOKIE,"synthetic",1800);
  expect(response.headers.get("set-cookie")).toMatch(/Path=\/.*Secure.*HttpOnly.*SameSite=lax/i);
  expect((await finishLogin(new URL("https://app.example.test/auth/callback?code=one&state=wrong"),login.ticket,config,provider))).toBeNull();
});

it("denies unverified accounts, step-up without proof and cross-origin writes", async ()=>{
  const config=privateConfig();
  const challenge=startLogin(config,true);
  expect(challenge.url.searchParams.get("max_age")).toBe("0");
  expect(challenge.url.searchParams.get("scope")).toBe("openid email profile");
  const req=(origin?:string)=>new Request("https://app.example.test/api/ai/providers",{
    method:"POST",headers:{cookie:SESSION_COOKIE+"="+"a".repeat(43),...(origin?{origin}:{})}
  });
  vi.stubEnv("IA_API_TOKEN","synthetic-service-credential-test-only");
  let owner=false, fresh=false;
  vi.stubGlobal("fetch",vi.fn(async ()=> Response.json({owner,fresh})));
  expect((await handler(req())).status).toBe(403);
  expect((await handler(req(config.origin))).status).toBe(403);
  owner=true;
  expect((await handler(req(config.origin))).status).toBe(403);
  fresh=true;
  expect((await handler(req(config.origin))).status).toBe(200);
  expect((await handler(req("https://other.test"))).status).toBe(403);
  vi.stubEnv("ALLOWED_EMAILS","");
  expect(()=>privateConfig()).toThrow();
});

it("rejects unverified email, wrong audience and stale assertions", async ()=>{
  const {verifiedEmail}=await import("./host-auth");
  const config=privateConfig();
  const ticket=readTicket(startLogin(config).ticket,config)!;
  const iat=Math.floor(Date.now()/1000);
  const good={iss:"https://accounts.google.com",aud:config.clientId,nonce:ticket.nonce,
    sub:"synthetic",email:"allowed@example.test",email_verified:true,iat,exp:iat+60};
  expect(verifiedEmail(good,ticket,config)).toBe(good.email);
  for(const change of [{email_verified:false},{aud:"elsewhere"},{exp:iat-1},{iat:iat-700},{iss:"other"}])
    expect(verifiedEmail({...good,...change},ticket,config)).toBeNull();
});

it("redirects old data coverage bookmarks without rendering a document", async () => {
  vi.stubEnv("APP_MODE", "demo");
  const response = await proxy(new NextRequest("https://app.example.test/data-health"));
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("https://app.example.test/evidence#archive");
  expect(response.body).toBeNull();
});
