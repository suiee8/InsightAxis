import { chromium } from "playwright-core";
import markets from "../../apps/api/src/insightaxis_api/market_registry.json" with { type: "json" };
import assert from "node:assert/strict";
const browser = await chromium.launch({channel: process.env.IA_BROWSER ?? "msedge"});
const page = await browser.newPage();
// Run against a local live instance. Analyze saves ordinary verdicts and snapshots.
const failures = [];
const perpsOnly = process.argv.includes("--perps");
const audit = {runs:0, candidates:0, structural:0, feasible:0, overCap:0, blockers:{}};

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
const fmt = n => n.toLocaleString("en-US",{maximumFractionDigits:8});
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
          assert.ok(text.includes("comparable pairs") && text.includes("Structure and volatility checks"));
          assert.equal(body.verdict,"No trade");
          assert.ok(body.geometry.feasible<=body.geometry.tested);
          audit.structural+=body.geometry.tested;
          audit.feasible+=body.geometry.feasible;
          if(body.geometry.volatilityFloorATR>5) audit.overCap++;
          assert.ok(Math.abs(body.geometry.volatilityFloorATR-body.preview.entry*body.sigma/body.atr)<1e-8);
          console.log("SUPPORT",JSON.stringify({symbol,tf,asOf:body.asOf,bars:body.n,report:body.report,ids:body.replays.map(r=>r.trial),...body.geometry,
            reasons:body.candidates.map(c=>c.reasons)}));
          assert.ok(body.sigma>0 && body.ewmaDays===3, "Missing complete UTC volatility history");
          assert.equal(body.candidates.length,["5m","15m"].includes(tf)?4:2);
          assert.ok(body.preview && text.includes("Preview"));
          assert.ok(text.includes("Required volatility distance "+fmt(body.preview.entry*body.sigma)));
          assert.ok(text.includes("No qualified paired replay"));
          assert.equal(body.chosen,null);
          assert.ok(text.includes(body.verdict));
          assert.ok(body.saved,"unsaved");
          const lines = body.overlay.filter(i=>i.group==="position" && i.kind==="line");
          assert.deepEqual(lines.map(i=>i.price),[body.preview.entry,body.preview.stop,...body.preview.targets]);
          for(const c of body.candidates) {
            checkLevels(c);
            audit.candidates++;
            assert.ok(!c.base && c.reasons.includes("Verified barrier history unavailable"));
            assert.equal(c.score,null);
            for(const reason of c.reasons) audit.blockers[reason]=(audit.blockers[reason]??0)+1;
            assert.ok(c.reasons.includes("Calibrated evidence unavailable"));
            assert.ok(c.reasons.includes("No qualified paired replay"));
            assert.ok(c.reasons.length);
            const card = page.locator("details[open] > section.vd-ov").nth(body.candidates.indexOf(c));
            const label = await card.innerText({timeout:3000});
            for(const n of [c.entry,c.stop,...c.targets]) assert.ok(label.includes(fmt(n)),fmt(n));
            const toggle = card.getByRole("button");
            if ((await toggle.getAttribute("aria-pressed"))!=="true") await toggle.click();
            const panel = await page.locator(".vd-body").innerText();
            assert.ok(panel.includes("Reference "+fmt(c.entry)) && panel.includes("Stop "+fmt(c.stop)+" \u00b7 TP1 "+fmt(c.targets[0])));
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
assert.equal(audit.candidates,104);
