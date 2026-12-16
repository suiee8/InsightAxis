// Run against an isolated demo production build with synthetic quotes only.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, realpathSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const root=realpathSync.native(process.env.IA_FIXTURE_BUILD || ".");
const dir=realpathSync.native(mkdtempSync(path.join(tmpdir(),"ia-perf-")));
const web=path.join(root,"apps/web");
const origin="http://127.0.0.1:13762";
const route="/api/v1/quotes?ids=binance%3ABTC%2FUSDT";
const demo=JSON.stringify({source:"demo",publishedAt:"2026-12-16T00:00:00Z",routes:{[route]:{quotes:{}}}});
const file=path.join(dir,"demo.json");
writeFileSync(file,demo);
const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,HOME:dir,
  NEXT_TELEMETRY_DISABLED:"1",APP_MODE:"demo",NEXT_PUBLIC_APP_MODE:"demo",APP_ORIGIN:origin,
  IA_DEMO_SNAPSHOT_FILE:file,IA_DEMO_SNAPSHOT_SHA256:createHash("sha256").update(demo).digest("hex"),
  IA_INTERNAL_API_URL:"http://127.0.0.1:9",NODE_ENV:"production"};
const chunks=path.join(web,".next/static/chunks");
const files=readdirSync(chunks,{recursive:true}).filter(f=>f.endsWith(".js")).map(f=>readFileSync(path.join(chunks,f)));
const budgets = [];
budgets.push(["client chunk",Math.max(...files.map(f=>f.length)) < 250000]);
console.log("Largest JS bytes",Math.max(...files.map(f=>f.length)),"gzip",Math.max(...files.map(f=>gzipSync(f).length)));
const child=spawn(process.execPath,[path.join(root,"node_modules/next/dist/bin/next"),"start","--hostname","127.0.0.1","--port","13762"],
  {cwd:web,env,windowsHide:true,stdio:"ignore"});
let browser;
try {
  for(let i=0;i<80;i++){
    assert.equal(child.exitCode,null);
    try{if((await fetch(origin+"/health")).ok) break;}catch{}
    await wait(250);
  }
  const times=[];
  for(let i=0;i<55;i++){
    const start=performance.now();
    const r=await fetch(origin+route);
    assert.equal(r.headers.get("x-ia-source"),"demo",String(r.status));
    await r.arrayBuffer();
    if(i>=5)times.push(performance.now()-start);
  }
  console.log("Warm quote snapshot p95 ms",times.sort((a,b)=>a-b)[47].toFixed(2));
  if(process.env.IA_LH){
    for(const mode of (process.argv.includes("--mobile") ? ["mobile"] : ["desktop","mobile"])){
      const report=path.join(dir,mode+".json");
      try {
        execFileSync(process.execPath,[process.env.IA_LH,origin,"--only-categories=performance","--output=json","--output-path="+report,
          "--quiet","--chrome-flags=--headless --disable-extensions --no-first-run --disable-background-networking",
          ...(mode==="desktop"?["--preset=desktop"]:[])],{env:{...env,CHROME_PATH:process.env.CHROME_PATH,LOCALAPPDATA:process.env.LOCALAPPDATA,USERPROFILE:process.env.USERPROFILE},stdio:"ignore",windowsHide:true,timeout:110000});
      }catch{console.log(mode,"CLI exited with error");}
      const result=JSON.parse(readFileSync(report,"utf8"));
      budgets.push([mode,result.categories.performance.score >= (mode==="desktop" ? 0.92 : 0.90)]);
      console.log(mode,result.lighthouseVersion,result.categories.performance.score,
        ...["first-contentful-paint","largest-contentful-paint","total-blocking-time","cumulative-layout-shift"].map(k=>result.audits[k].displayValue));
    }
  }
  if(process.argv.includes("--review")){
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:940}});
    await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    page.setDefaultTimeout(6000);
    console.log("Screenshots",dir);
    // Demonstration values for the README only. Performance runs use the same empty fixture.
    await page.route("**/api/v1/quotes?*",async r=>{
      const ids=new URL(r.request().url()).searchParams.get("ids").split(",");
      const quotes=Object.fromEntries(ids.map((id,i)=>[id,{
        last:[64720,3240,2325,29.14][i],change_pct:[1.24,-0.78,0.31,1.17][i],
        ts:Date.UTC(2026,11,16,9),delayed:true,
      }]));
      await r.fulfill({json:{quotes}});
    });
    const home=await page.goto(origin);
    assert(home.headers()["content-security-policy"].includes("manifest-src 'self'"));
    await page.evaluate(()=>document.fonts.ready);
    await wait(1400);
    await page.screenshot({path:path.join(dir,"dashboard.png")});
    await page.getByRole("button",{name:"Take a tour"}).click();
    await page.getByRole("button",{name:"Next"}).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("?");
    await page.getByRole("heading",{name:"Keyboard shortcuts"}).waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("/");
    await page.getByRole("dialog",{name:"Search symbols"}).waitFor();
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+"/settings");
    await page.evaluate(()=>document.fonts.ready);
    await wait(900);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(dir,"settings.png")});
    assert.equal((await page.goto(origin+"/missing-page"))?.status(),404);
    for(const asset of ["/manifest.webmanifest","/icon.png","/app-192.png","/app-512.png","/opengraph-image"]){
      assert.equal((await fetch(origin+asset)).status,200,asset);
    }
    console.log("Review passed",dir);
  }
  for(const [metric,passed] of budgets) assert(passed,metric+" performance budget missed");
}finally{await browser?.close();child.kill();}
