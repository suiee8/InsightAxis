// Hermetic cached Analyze test. The browser cannot reach a live service.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { rolldown } from "rolldown";
import { resolve } from "node:path";
import assert from "node:assert/strict";
async function bundle(input,platform){
  const build=await rolldown({input,platform,resolve:{alias:{"@":resolve("apps/web/src")}},
    transform:{jsx:{runtime:"automatic"},define:{"process.env.NODE_ENV":'"production"'}},
    plugins:[{name:"isolate",resolveId(id){
      return ["next/link","node:crypto"].includes(id)&&platform==="browser"?"\0"+id:null;
    },load(id){
      if(id==="\0next/link")return 'export default "a"';
      if(id==="\0node:crypto")return 'export function createHash(){throw Error("client hash")}';
      if(id.endsWith("server/token.ts"))return 'export function authHeaders(){return {}}';
    }}]});
  try{return (await build.generate({format:platform==="browser"?"iife":"esm",codeSplitting:false})).output[0].code;}
  finally{await build.close();}
}
const client=await bundle("scripts/e2e/phase23-panel.tsx","browser");
const server=await bundle("apps/web/src/server/perp-plan.ts","node");
const {analyzePerp,layers,evaluateCandidate}=await import("data:text/javascript;base64,"+Buffer.from(server).toString("base64"));
const req={venue:"binance",symbol:"BTC/USDT:USDT",timeframe:"5m"};
const end=Math.floor(Date.now()/300000)*300000;
const bars=Array.from({length:1000},(_,i)=>{
  const c=100+8*Math.sin((i-999)*Math.PI/12);
  return {t:end-(1000-i)*300000,c,o:c,h:c+.4,l:c-.4,v:100,bv:56,closed:true};
});
const cols=Object.fromEntries(Object.keys(bars[0]).map(k=>[({t:"ts",closed:"is_closed"})[k]??k,bars.map(b=>b[k])]));
const seeded=process.argv.includes("--seeded");
const frame=seeded?JSON.parse(readFileSync("data/quant-research/phase24/seed.json","utf8")):
  {...req,series:{"5m":cols},context:{tick:.01},models:[],report:null,calendar:"fixture"};
const clock=()=>frame.observed??Date.now();
let age=0;
global.fetch=async url=>Response.json(url.includes("snapshot")?{}:{...frame,observed:clock()-age});
const score={n:80,expected:.5,bound:[.1,.9],probability:.65,interval:[.55,.75]};
for(const sign of [-1,1]){
  const input={side:sign===1?"long":"short",entry:100,stop:100-sign*2,targets:[2,4,6].map(v=>100+v*sign)};
  const r=evaluateCandidate(input,1,.01,score);
  assert.deepEqual(r.rr,[1,2,3]);assert.equal(r.reasons.length,0);
  assert.ok(evaluateCandidate(input,1,.01,{...score,bound:[0,.9]}).reasons.length);
  assert.ok(evaluateCandidate(input,1,.03,score).reasons.length);
}
const test=layers(bars,300000,frame.context,{sigma:.01,scores:{}},"neutral");
assert.ok(test.overlay.some(i=>i.group==="forecast"));
age=5000;
await assert.rejects(analyzePerp(req,clock),/cached frame/);
age=0;
const browser=await chromium.launch({channel:process.env.IA_BROWSER_CHANNEL??"msedge",headless:true});
const times=[];
const initial=process.memoryUsage().rss;
let peak=initial;
try{
  for(const width of [1440,768,390]){
    const page=await browser.newPage({viewport:{width,height:840}});
    page.setDefaultTimeout(4000);
    page.on("pageerror",e=>console.error(e.message));
    await page.route("**/*",async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==="/")return route.fulfill({contentType:"text/html",body:'<canvas height="400"></canvas><main></main><script src="/client.js"></script>'});
      if(path==="/client.js")return route.fulfill({contentType:"application/javascript",body:client});
      if(path==="/api/analyze"){
        assert.equal(route.request().postDataJSON().paperPlan,true);
        const plan=await analyzePerp(req,clock);
        assert.ok(plan.preview && plan.overlay.some(i=>i.group==="position"));
        if(seeded){
          assert.ok(plan.preview.base.bound[0]<0);
          assert.ok(plan.candidates.every(r=>r.base.bound[0]<=plan.preview.base.bound[0]));
        }
        assert.equal(plan.verdict,"No trade");
        peak=Math.max(peak,process.memoryUsage().rss);
        return route.fulfill({json:plan});
      }
      return route.fulfill({json:[]});
    });
    await page.goto("http://fixture.local/");
    await page.locator(".vd-run").waitFor();
    for(let i=0;i<7;i++){
      const elapsed=await page.evaluate(async()=>{
        const start=performance.now();
        document.querySelector(".vd-run").click();
        await new Promise(resolve=>requestAnimationFrame(resolve));
        while(!document.querySelector("[data-ov-group]")||document.querySelector(".vd-run").disabled){
          if(performance.now()-start>2900) throw Error(document.body.innerText.slice(0,200));
          await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        await new Promise(resolve=>requestAnimationFrame(resolve));
        return performance.now()-start;
      });
      times.push(elapsed);
    }
    if(seeded)await page.getByText("No trade (expected value after costs is not positive)",{exact:false}).first().waitFor();
    await page.getByText("Paper-trade this preview").click();
    await page.getByText("Manual paper trade logged").waitFor();
    await page.getByText("Preview levels").first().click();
    const pixels=()=>page.evaluate(()=>document.querySelector("canvas").toDataURL());
    for(const group of ["position","clusters","channel","profile","state","fibonacci","supply","forecast"]){
      const toggle=page.locator('[data-ov-group="'+group+'"]');
      const before=await pixels();
      await toggle.uncheck();
      assert.ok(!(await page.locator("canvas").getAttribute("data-layers")).includes(group));
      assert.ok(before!==await pixels(),group);
      await toggle.check();
    }
    await page.close();
  }
  times.sort((a,b)=>a-b);
  console.log({n:times.length,p95:times[Math.ceil(.95*times.length)-1],max:times.at(-1),initialMiB:initial/2**20,peakMiB:peak/2**20});
  assert.ok(times.at(-1)<3000);
}finally{await browser.close();}
