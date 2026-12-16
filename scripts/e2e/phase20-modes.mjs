import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, realpath, writeFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const folder = await mkdtemp(join(tmpdir(),"insightaxis-mode-test-"));
try {
  const file = join(folder,"demo.json");
  const demo = JSON.stringify({ source:"demo",publishedAt:"2026-12-09T00:00:00Z",routes:{"/api/v1/quotes?ids=binance%3ABTC%2FUSDT":{quotes:{}}} });
  await writeFile(file,demo);
  for (const mode of ["demo","private-host"]) {
    const env = {...process.env, APP_MODE:mode, NEXT_PUBLIC_APP_MODE:mode, APP_ORIGIN:"https://app.example.test",
      AUTH_SECRET:randomBytes(32).toString("hex"), IA_API_TOKEN:randomBytes(32).toString("hex"),
      GOOGLE_CLIENT_ID:"fixture-app", GOOGLE_CLIENT_SECRET:"fixture-oauth-secret", ALLOWED_EMAILS:"allowed@example.test",
      IA_DEMO_SNAPSHOT_FILE:await realpath(file), IA_DEMO_SNAPSHOT_SHA256:createHash("sha256").update(demo).digest("hex"),
      IA_INTERNAL_API_URL:"http://127.0.0.1:9", IA_DEV_WEB_PORT:"3206" };
    if(mode==="demo"){
      for(const key of Object.keys(env)){
        if(key.endsWith("_API_KEY") || ["IA_API_TOKEN","IA_API_TOKEN_FILE","IA_MASTER_SECRET","GOOGLE_CLIENT_SECRET","AUTH_SECRET"].includes(key))
          delete env[key];
      }
    }
    const child = spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"dev","--hostname","127.0.0.1","--port","3206"],
      {cwd:resolve("apps/web"),env,stdio:"ignore",detached:process.platform!=="win32"});
    try {
      const url="http://127.0.0.1:3206";
      let online=false;
      for(let i=0;i<40;i++) {
        try { online=(await fetch(url+"/health?live=1",{signal:AbortSignal.timeout(1200)})).ok; } catch { /* startup */ }
        if(online) break;
        assert.equal(child.exitCode,null,mode+" process stopped");
        await sleep(500);
      }
      assert.ok(online,mode+" health unavailable");
      if(mode==="demo"){
        const snapshot=await fetch(url+"/api/v1/quotes?ids=binance%3ABTC%2FUSDT");
        assert.equal(snapshot.status,200);
        assert.equal(snapshot.headers.get("x-ia-source"),"demo");
        assert.equal((await fetch(url+"/api/v1/quotes?ids=missing")).status,503);
        assert.equal((await fetch(url+"/api/phase12",{method:"POST"})).status,403);
        assert.equal((await fetch(url+"/")).status,200);
        const controls=await (await fetch(url+"/privacy/manage")).text();
        assert.match(controls,/Demo mode has no private account/);
        assert.doesNotMatch(controls,/Delete my profile/);
      }else{
        const page=await fetch(url+"/trading",{redirect:"manual"});
        assert.equal(page.headers.get("location"),"https://app.example.test/signin");
        assert.ok(page.headers.has("strict-transport-security"));
        assert.equal((await fetch(url+"/api/v1/quotes")).status,401);
        assert.equal((await fetch(url+"/api/phase12",{method:"POST",headers:{origin:"https://foreign.test"}})).status,403);
        assert.equal((await fetch(url+"/health")).status,503);
        assert.equal((await fetch(url+"/auth/google",{redirect:"manual"})).status,404);
        // The signed backend is offline here. The OIDC browser fixture covers successful issuance.
        const start=await fetch(url+"/auth/google",{method:"POST",redirect:"manual",headers:{origin:env.APP_ORIGIN}});
        assert.equal(start.headers.get("location"),env.APP_ORIGIN+"/signin?refused=busy");
        assert.equal(start.headers.has("set-cookie"),false);
      }
      console.log(mode,"server smoke passed");
    } finally {
      if (process.platform==="win32") spawnSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{stdio:"ignore"});
      else if(child.pid) process.kill(-child.pid,"SIGTERM");
      await sleep(700);
    }
  }
} finally {
  await rm(join(folder,"demo.json"),{force:true});
  await rmdir(folder);
}
