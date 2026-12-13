import { chromium } from "playwright-core";
import markets from "../../apps/api/src/insightaxis_api/market_registry.json" with { type: "json" };
import assert from "node:assert/strict";
const browser = await chromium.launch({channel: process.env.IA_BROWSER ?? "msedge"});
const page = await browser.newPage();
// Run against a local live instance. Analyze saves ordinary verdicts and snapshots.
const failures = [];
const perpsOnly = process.argv.includes("--perps");
const audit = {runs:0, candidates:0, blockers:{}};

const minutes = {"3m":3,"30m":30,"2h":120,"6h":360,"12h":720,"1m":1, "5m":5, "15m":15, "1h":60, "4h":240, "1d":1440};
function checkLevels(c) {
  assert.ok(["long", "short"].includes(c.side));
  const sign = c.side === "long" ? 1 : -1;
  const risk = sign * (c.entry - c.stop);
  assert.ok(risk > 0 && c.entry > 0 && c.stop > 0 && c.targets.length > 0);
  c.targets.forEach((target,i) => {
    assert.ok(target > 0 && sign * (target - (c.targets[i-1] ?? c.entry)) > 0);
    assert.ok(Math.abs(sign * (target - c.entry) / risk - c.rr[i]) < 0.011, "inconsistent R");
  });
}
page.on("pageerror", e => failures.push(e.message));
try {
  await page.goto((process.env.IA_WEB_URL ?? "http://127.0.0.1:3000") + "/trading");
  for (const {symbol} of markets) {
    if (perpsOnly && !symbol.endsWith(":USDT")) continue;
    await page.locator('.wl-item[data-symbol="'+symbol+'"]').click();
    for (const tf of symbol.endsWith(":USDT") ? Object.keys(minutes) : ["1m","5m","15m","1h","4h","1d"]) {

      try {
        await page.getByRole("group",{name:"Timeframe",exact:true}).getByText(tf==="1d"?"1D":tf,{exact:true}).first().click();
        await page.waitForFunction(label=>document.body.innerText.includes(label+"\nO "),symbol+" \u00b7 "+tf,{timeout:15000});
        const result = page.waitForResponse(r=>r.url().endsWith("/api/analyze"),{timeout:65000});
        const start = Date.now();
        await page.locator(".panel-head .vd-run").click();
        const response = await result;
        const body = await response.json();
        const elapsed = Date.now()-start;
        const req = response.request().postDataJSON();
        assert.equal(req.symbol,symbol);
        assert.equal(req.timeframe,tf);
        assert.ok(response.ok(),response.status()+" "+body.detail);
        await page.locator(".panel-head .vd-run:not([disabled])").waitFor();
        const text = await page.locator(".vd-body").innerText();
        assert.equal(await page.locator(".vd-error").count(),0,text.slice(0,130));
        assert.equal(body.symbol,symbol);
        assert.equal(body.timeframe,tf);
        const span = minutes[tf]*60000;
        assert.equal(body.asOf % span,0);
        assert.ok(body.asOf+span <= Date.now());
        assert.equal(req.paperPlan,symbol.endsWith(":USDT"));
        console.log(symbol,tf,elapsed,body.bias ?? body.verdict,body.plan?.side ?? body.candidates?.length ?? "no-plan");
        if (req.paperPlan) {
          audit.runs++;
          assert.ok(body.report && body.models.every(m=>m.status!=="enabled"));
          assert.ok(body.replays.length>0 && body.replays.every(r=>r.guarded===0 && r.blockers.length));
          const {tier,best,codes,asOf,hash,market,offHours}=body;
          console.log("TIER",JSON.stringify({symbol,tf,tier,codes,asOf,hash,market,offHours,n:body.n,
            observed:body.observed,start:body.start,side:best?.side,strict:body.geometry.strictReasons,
            development:body.development?.fingerprint,report:body.report,engine:body.fingerprint,
            lower:best?.estimate?.bound[0],rejected:body.candidates.map(c=>c.codes)}));
          assert.ok(body.geometry.strictReasons.every(r=>r.includes("No qualified paired replay")&&r.includes("Calibrated evidence unavailable")));
          assert.equal(body.chosen,null);
          assert.equal(tier,best?"Plan available (unvalidated, discretionary)":"No trade");
          assert.ok(text.includes(tier)&&text.includes("Unvalidated")&&text.includes("Why no evidence"));
          assert.ok(body.saved,"unsaved");
          assert.ok(body.reference.value>0);
          assert.ok(body.development?.fingerprint);
          const items=body.overlay.filter(i=>i.group==="position");
          if(best){
            assert.ok((symbol.startsWith("XA")?["4h","1d"]:["1h","4h","1d"]).includes(tf));
            assert.ok(best.costShare<=.15 && !best.codes.length);
            assert.deepEqual(items.filter(i=>i.kind==="line").map(i=>i.price),[best.entry,best.stop,...best.targets]);
            assert.equal(items.filter(i=>i.kind==="zone").length,2);
            assert.ok(text.includes("Paper-trade this plan"));
          } else assert.ok(codes.length&&!items.length);
          for(const c of body.candidates){
            checkLevels(c);
            audit.candidates++;
            assert.equal(c.score,null);
            assert.ok(c.estimate && text.includes("n="+c.estimate.n));
            for(const reason of c.codes) audit.blockers[reason]=(audit.blockers[reason]??0)+1;
          }
        } else {
          assert.ok(body.recorded,"verdict not saved");
          assert.equal(await page.locator(".vd-plan").count(),body.plan?1:0);
          assert.equal(await page.locator(".vd-bias").getAttribute("data-bias"),body.bias);
          if (body.plan) {
            checkLevels(body.plan);
            const rows = await page.locator(".vd-plan tbody tr td:first-of-type").allTextContents();
            [body.plan.entry,body.plan.stop,...body.plan.targets].forEach((n,i)=>{
              const displayed = rows[i+1].replaceAll(",","");
              const digits = displayed.split(".")[1]?.length ?? 0;
              assert.ok(Math.abs(Number(displayed)-n) <= 0.501*10**-digits);
            });
          }
        }
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      } catch(e) {
        console.log("FAIL",symbol,tf,e.message.slice(0,150));
        failures.push([symbol,tf,e.message.slice(0,120)]);
      }
    }
  }
} finally { await browser.close(); }
console.log(JSON.stringify(audit));
assert.deepEqual(failures,[]);
assert.equal(audit.runs,44);
assert.equal(audit.candidates,88);
