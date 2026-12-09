import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import axe from "axe-core";

const target = process.env.IA_AUDIT_URL ?? "http://127.0.0.1:3000";
const root = path.resolve("artifacts/site-audit-2");
const screens = path.join(root, "screenshots");
await fs.mkdir(screens,{recursive:true});
const browser = await chromium.launch({ executablePath: process.env.IA_BROWSER_EXECUTABLE,
  headless: true, args: ["--disable-gpu"] });
const routes = ["/", "/trading", "/atlas", "/atlas/btc", "/atlas/eth", "/atlas/gold", "/atlas/silver",
  "/collection","/backtest","/evidence","/data-health","/planner","/settings/ai","/alerts","/status",
  "/methodology","/about","/privacy","/terms","/risk-disclaimer","/missing-audit-route"];
const tradingOnly = process.env.IA_AUDIT_TRADING_ONLY === "1";
const interactionsOnly = process.env.IA_AUDIT_INTERACTIONS_ONLY === "1";
const measurements = path.join(root,"audit-measurements.json");
const firstPass = tradingOnly || interactionsOnly ? JSON.parse(await fs.readFile(measurements,"utf8")) : null;
const result = firstPass?.routes.filter(r=>!tradingOnly || interactionsOnly || r.route!=="/trading") ?? [];
const failureChecks = firstPass?.failureChecks.filter(r=>r.route!=="/search" && (!tradingOnly || interactionsOnly || r.route!=="/trading")) ?? [];
const interactions = [];
async function test(route,width) {
  const page = await browser.newPage({viewport:{width,height:width===390?844:900},reducedMotion:"reduce"});
  let errors=0;
  let failed=0;
  page.on("pageerror",()=>errors++);
  page.on("response",r=>{ if(r.status()>=400 && r.url().includes("/api/")) failed++; });
  try {
    const r=await page.goto(target+route,{timeout:45000,waitUntil:"domcontentloaded"});
    assert.ok(r);
    const status=r.status();
    const slug=route==="/"?"home":route.slice(1).replaceAll("/","-");
    if(route==="/trading") await page.waitForFunction(()=>window.__insightaxis?.bars()>0,null,{timeout:25_000}).catch(()=>null);
    if(route==="/evidence" || route==="/data-health") await page.locator("#benchmarks").waitFor({timeout:12_000}).catch(()=>null);
    if(route==="/status") await page.locator(".status-grid").waitFor({timeout:12_000}).catch(()=>null);
    if(route==="/collection") await page.locator(".collection-hud").waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await page.addScriptTag({content:axe.source});
    const violations=await page.evaluate(async()=> (await window.axe.run({runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","best-practice"]}})).violations
      .map(v=>({id:v.id,impact:v.impact,count:v.nodes.length})));
    const masks=page.locator('input[type=password], .ai-model-id, [data-personal], .ledger-notes, #recent-alerts ul');
    await page.screenshot({path:path.join(screens,`${slug}-${width}.png`),animations:"disabled", mask:[masks]});
    let skip=false;
    let tabs=0;
    if(route!=="/missing-audit-route"){
      await page.keyboard.press("Tab");
      if(await page.evaluate(()=>document.activeElement?.classList.contains("skip"))){
        await page.keyboard.press("Enter");
        skip=await page.evaluate(()=>document.activeElement?.id==="main");
      }
      const seen=new Set();
      for(let i=0;i<80;i++) {
        await page.keyboard.press("Tab");
        const key=await page.evaluate(()=>{
          const active=document.activeElement;
          if(!active||active===document.body) return "";
          return String([...document.querySelectorAll("*")].indexOf(active));
        });
        if(!key||seen.has(key)) break;
        seen.add(key);
      }
      tabs=seen.size;
    }
    result.push({route,width,status,violations,skip,tabs,pageErrors:errors,apiFailures:failed,
      overflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),
      chartBars:route==="/trading"?await page.evaluate(()=>window.__insightaxis?.bars()??0):undefined});
    console.log(width,route,status,violations.map(v=>v.id).join(",")||"axe clean");
  } finally {await page.close();}
}
async function verifyFailure(route, pattern, command) {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const record={route, command, serviceUnavailable:false, recovered:false, loadingWhileFailed:null};
  try {
    await page.route(pattern,r=>r.abort("failed"));
    await page.goto(target+route,{waitUntil:"domcontentloaded"});
    const retry=page.getByRole("button",{name:command,exact:true}).first();
    await retry.waitFor({timeout:20000});
    record.serviceUnavailable=true;
    record.loadingWhileFailed=await page.getByText(/Loading (precomputed|saved replay|providers|older bars)/).count();
    await page.screenshot({path:path.join(screens,route.slice(1).replaceAll("/","-")+"-retry-390.png"),animations:"disabled"});
    await page.unroute(pattern);
    await retry.click();
    await retry.waitFor({state:"hidden",timeout:20000});
    record.recovered=true;
  } catch { /* Report unavailable test paths without failing all route checks. */ }
  finally {failureChecks.push(record);await page.close();}
}

async function verifyInteractions() {
  const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:"no-preference"});
  try {
    await page.goto(target+"/trading",{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>window.__insightaxis?.bars()>0,null,{timeout:25_000});

    const motion = page.getByRole("button",{name:"Reduce motion"});
    await motion.press("Enter");
    await page.waitForFunction(()=>document.documentElement.dataset.motion==="off");
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.motion==="off");
    interactions.push("Motion setting persists after keyboard toggle and reload");

    const search = page.getByRole("button",{name:"Search",exact:true});
    await search.press("Enter");
    const dialog = page.getByRole("dialog",{name:"Search symbols"});
    await dialog.waitFor();
    assert.ok(await dialog.getByRole("combobox").evaluate(e=>e===document.activeElement));
    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press("Tab");
      assert.ok(await dialog.evaluate(e=>e.contains(document.activeElement)));
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.ok(await search.evaluate(e=>e===document.activeElement));
    interactions.push("Search dialog initial focus, Tab containment, Escape and focus return");

    await page.route("**/api/v1/symbols/search?*",r=>r.abort("failed"));
    await search.press("Enter");
    await dialog.getByRole("combobox").fill("BTC");
    const retry = dialog.getByRole("button",{name:"Retry search"});
    await retry.waitFor();
    const loadingWhileFailed = await dialog.getByText("Searching exchanges…").count();
    await page.unroute("**/api/v1/symbols/search?*");
    await retry.press("Enter");
    await dialog.getByText(/results? across enabled venues/).waitFor();
    assert.equal(await retry.count(),0);
    assert.ok(await dialog.getByRole("option").count()>0);
    failureChecks.push({route:"/search",command:"Retry search",serviceUnavailable:true,recovered:true,loadingWhileFailed});
    await dialog.getByRole("button",{name:"Close",exact:true}).press("Enter");
    await dialog.waitFor({state:"hidden"});

    const tools = page.getByRole("button",{name:"Chart settings",exact:true});
    await tools.waitFor();
    if (await tools.getAttribute("aria-expanded")==="false") await tools.press("Enter");
    for (const [testId,group] of [["indicator-button","Indicators"],["pattern-button","Structure and patterns"]]) {
      const trigger = page.getByTestId(testId);
      await trigger.waitFor();
      await trigger.press("Enter");
      const first = page.getByRole("group",{name:group,exact:true}).locator("input[type=checkbox]:enabled").first();
      await first.waitFor();
      await page.keyboard.press("Tab");
      assert.ok(await first.evaluate(e=>e===document.activeElement),group+" keyboard entry");
      await page.keyboard.press("Escape");
      await first.waitFor({state:"hidden"});
      assert.ok(await trigger.evaluate(e=>e===document.activeElement),group+" focus return");
      interactions.push(group+" opens, accepts Tab and restores focus on Escape");
    }

    const zone = page.getByLabel("Chart time");
    await zone.press("End");
    await page.waitForFunction(()=>document.querySelector(".chart-zone select")?.value==="local");
    await page.locator(".verdict-slot").scrollIntoViewIfNeeded();
    await page.getByRole("heading",{name:"Analyst verdict",exact:true}).waitFor();
    interactions.push("Chart time keyboard selection and deferred verdict on scroll");

    for (const width of [390, 768]) {
      await page.setViewportSize({width, height:844});
      await page.goto(target+"/evidence#benchmarks",{waitUntil:"domcontentloaded"});
      const table = page.getByRole("region",{name:"Selected archived benchmarks"});
      await table.waitFor();
      assert.ok(await table.evaluate(e=>e.scrollWidth>e.clientWidth));
      await table.press("ArrowRight");
      await page.waitForFunction(()=>document.querySelector(".benchmark-table")?.scrollLeft>0);
      await page.screenshot({path:path.join(screens,`evidence-benchmarks-${width}.png`),animations:"disabled"});
      interactions.push(`Evidence benchmark table scrolls by keyboard at ${width}px`);
    }
  } finally {
    await page.close();
  }
}

try {
  if (!interactionsOnly) {
    for (const width of [1440,768,390]) {
      for (const route of tradingOnly ? ["/trading"] : routes) await test(route,width);
    }
    for (const [route,pattern,command] of [
      ["/collection","**/api/phase12?*","Retry"],
      ["/evidence","**/api/phase12?*","Retry"],
      ["/alerts","**/api/v1/alerts/status","Retry status"],
      ["/settings/ai","**/api/ai/providers","Retry settings"],
      ["/trading","**/api/v1/candles?*","Retry"],
      ["/trading","**/api/v1/evidence/live-venues","Retry feed settings"],
    ]) if (!tradingOnly || route==="/trading") await verifyFailure(route,pattern,command);
  }
  await verifyInteractions();
  assert.deepEqual(result.filter(r=>r.status!==(r.route==="/missing-audit-route"?404:200)
    || r.violations.length || r.pageErrors || r.apiFailures || r.overflow
    || (r.status===200 && !r.skip) || (r.route==="/trading" && !r.chartBars)),[]);
  assert.deepEqual(failureChecks.filter(r=>!r.serviceUnavailable || !r.recovered || r.loadingWhileFailed!==0),[]);
} finally {
  await browser.close();
  await fs.writeFile(measurements,JSON.stringify({routes:result, failureChecks, interactions},null,2)+"\n");
}
