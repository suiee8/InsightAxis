// Production Next build + real signed session middleware, ephemeral origin, no real credentials.
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:https";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const root=fileURLToPath(new URL("../../",import.meta.url));
const build=process.env.IA_FIXTURE_BUILD??root;
const here=path.join(root,"scripts/security");
const dir=realpathSync.native(mkdtempSync(path.join(tmpdir(),"ia-test-")));
const origin="https://127.0.0.1:18443";
const random=()=>randomBytes(32).toString("hex");
const env={PATH:process.env.PATH, SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,HOME:dir,
  PYTHONPATH:path.join(root,"apps/api/src"),IA_DATA_DIR:dir,NEXT_TELEMETRY_DISABLED:"1",
  IA_API_TOKEN:random(),AUTH_SECRET:random(),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:random(),
  ALLOWED_EMAILS:"owner@example.test",APP_MODE:"private-host",NEXT_PUBLIC_APP_MODE:"private-host",
  APP_ORIGIN:origin,IA_INTERNAL_API_URL:"http://127.0.0.1:18000",NODE_ENV:"production"};
const children=[];
let browser,server;
const check=(ok,stage)=>{if(!ok)throw Error(stage);};
const launch=(exe,args,cwd)=>{
  const child=spawn(exe,args,{env,cwd,windowsHide:true,stdio:"ignore"});
  children.push(child);
  child.on("error",()=>{child.failed=true;});
};
async function ready(url) {
  for(let i=0;i<100;i++) {
    check(children.every(c=>!c.failed && c.exitCode===null),"fixture process exited");
    try {if ((await fetch(url,{signal:AbortSignal.timeout(1000)})).ok) return;} catch {}
    await sleep(200);
  }
  throw Error("fixture readiness");
}
let stage="startup";
try {
  execFileSync(process.env.IA_OPENSSL??"openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
    "-subj","/CN=127.0.0.1","-keyout","key.pem","-out","cert.pem"],{stdio:"ignore",cwd:dir,windowsHide:true});
  launch(path.join(root,"apps/api/.venv",process.platform==="win32"?"Scripts/python.exe":"bin/python"),
    [path.join(here,"session_fixture.py")],dir);
  await ready(env.IA_INTERNAL_API_URL+"/health");
  stage="private web startup";
  launch(process.execPath,["--require",path.join(here,"mock-google.cjs"),path.join(build,"node_modules/next/dist/bin/next"),
    "start","--hostname","127.0.0.1","--port","13000"],path.join(build,"apps/web"));
  await ready("http://127.0.0.1:13000/health");
  server=createServer({key:readFileSync(path.join(dir,"key.pem")),cert:readFileSync(path.join(dir,"cert.pem"))},(req,res)=>{
    if (req.url==="/auth/google" && req.headers.origin!==origin) console.log("Unexpected form origin");
    const up=request({hostname:"127.0.0.1",port:13000,path:req.url,method:req.method,
      headers:{...req.headers,"x-forwarded-proto":"https"}},r=>{
        if((req.url==="/auth/google" || req.url==="/auth/verify-profile") && r.statusCode===303){
          const login=new URL(r.headers.location,origin);
          if(login.origin==="https://accounts.google.com"){
            const q=login.searchParams;
            const next=new URL("/auth/callback",origin);
            next.searchParams.set("code",q.get("nonce")+"."+q.get("code_challenge"));
            next.searchParams.set("state",q.get("state"));
            r.headers.location=next.href;
          } else console.log("Challenge rejected by session service");
        }
        res.writeHead(r.statusCode,r.headers);r.pipe(res);
      });
    up.on("error",()=>{if(!res.headersSent) res.writeHead(502);res.end();});
    req.pipe(up);
  });
  await new Promise((resolve,reject)=>server.once("error",reject).listen(18443,"127.0.0.1",resolve));
  stage="browser launch";
  browser=await chromium.launch({headless:true,channel:process.platform==="win32"?"msedge":undefined});
  const ctx=await browser.newContext({ignoreHTTPSErrors:true});
  const page=await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.origin===origin) return route.continue();
    return route.abort();
  });
  stage="nonce and response headers";
  const res=await page.goto(origin+"/signin");
  const headers=res.headers();
  for(const key of ["strict-transport-security","content-security-policy","cross-origin-opener-policy",
      "cross-origin-embedder-policy","cross-origin-resource-policy",
      "permissions-policy","x-content-type-options","referrer-policy"]) check(headers[key],stage);
  const csp=headers["content-security-policy"];
  const nonce=csp.match(/'nonce-([^']+)'/)?.[1];
  check(nonce && !csp.includes("unsafe-eval") && !/script-src [^;]*unsafe-inline/.test(csp),stage);
  check(await page.evaluate(n=>Array.from(document.scripts).some(s=>s.nonce===n) &&
    Array.from(document.scripts).every(s=>s.src||s.nonce===n),nonce),stage);
  check((await ctx.request.get(origin+"/signin")).headers()["content-security-policy"]!==csp,stage);
  stage="anonymous API";
  check((await ctx.request.get(origin+"/api/v1/time")).status()===401,stage);
  stage="accessibility";
  await page.evaluate(({nonce,source})=>{
    const script=document.createElement("script");
    script.nonce=nonce;
    script.textContent=source;
    document.head.appendChild(script);
  },{nonce,source:readFileSync(path.join(root,"node_modules/axe-core/axe.min.js"),"utf8")});
  const violations=await page.evaluate(async()=> (await window.axe.run()).violations.filter(v=>["serious","critical"].includes(v.impact)).map(v=>v.id));
  if(violations.length) console.error("Accessibility rules",violations.join(","));
  check(!violations.length,stage);
  stage="OIDC sign-in";
  await page.getByRole("button",{name:"Sign in with Google"}).click();
  await page.waitForURL(origin+"/",{waitUntil:"commit",timeout:6000});
  const session=(await ctx.cookies()).find(c=>c.name==="__Host-ia-session");
  check(session?.secure&&session.httpOnly&&session.sameSite==="Lax",stage);
  stage="authorized read";
  check((await ctx.request.get(origin+"/api/v1/time")).ok(),stage);
  stage="private data controls";
  check((await ctx.request.get(origin+"/health")).ok(),stage);
  await page.goto(origin+"/privacy/manage");
  await page.getByRole("button",{name:"Download JSON"}).waitFor();
  const denied=await page.evaluate(async()=> (await fetch("/auth/personal-export",{method:"POST"})).status);
  stage="stale export status "+denied;
  check(denied===403,stage+" fresh identity ("+denied+")");
  check((await ctx.request.post(origin+"/auth/personal-delete",{
    headers:{origin:"https://untrusted.example.test","x-ia-confirm":"DELETE PROFILE"}
  })).status()===403,stage);
  stage="profile verification";
  await Promise.all([
    page.waitForResponse(r=>r.url()===origin+"/privacy/manage" && r.status()===200,{timeout:8000}),
    page.getByRole("button",{name:"Verify identity"}).click()
  ]);
  stage="verified export";
  const exported=await ctx.request.post(origin+"/auth/personal-export",{headers:{origin}});
  check(exported.ok() && (await exported.json()).email==="owner@example.test",stage);
  stage="sign-out";
  check((await ctx.request.post(origin+"/auth/signout",{headers:{origin},maxRedirects:0})).status()===303,stage);
  check((await ctx.request.get(origin+"/api/v1/time")).status()===401,stage);
  console.log("Headers, sign-in accessibility, OIDC, authorized read and logout passed");
} catch (error) {
  console.error("Browser fixture failed during "+stage,error.name);
  process.exitCode=1;
} finally {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  for(const child of children) child.kill();
}
