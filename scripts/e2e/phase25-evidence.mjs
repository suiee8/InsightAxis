import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright-core";

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3000";
const report = JSON.parse(await readFile("docs/phase25.json","utf8"));
const browser = await chromium.launch({channel:process.env.IA_BROWSER ?? "msedge"});
try {
  for (const width of [1440,768,390]) {
    const page = await browser.newPage({viewport:{width,height:900}});
    const errors = [];
    page.on("pageerror", error=>errors.push(error.message));
    await page.goto(base+"/trading");
    const symbol="BTC/USDT:USDT";
    await page.locator('.wl-item[data-symbol="'+symbol+'"]').first().click();
    const group=page.getByRole("group",{name:"Timeframe",exact:true}).first();
    await group.locator("button").nth(10).waitFor();
    assert.equal(await group.locator("button").count(),11);
    await group.getByText("3m",{exact:true}).click();
    const details=page.locator(".research-table");
    await details.locator("summary").filter({hasText:"3m research"}).click();
    await details.getByText(/Development through/).waitFor({timeout:15000});
    await details.locator("tbody tr").nth(10).waitFor();
    const rows=details.locator("tbody tr");
    assert.equal(await rows.count(),11);
    const current=rows.locator("xpath=self::tr[@aria-current='true']");
    assert.equal(await current.count(),1);
    const trial=report.trials.find(t=>t.spec.symbol==="BTCUSDT" && t.spec.timeframe==="3m");
    assert.equal(await current.locator("td").first().innerText(),String(trial.result.diagnostic.n));
    assert.ok((await details.innerText()).includes("Forward window"));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const checked=await page.evaluate(async symbol=>{
      const url="/api/v1/learning/quant/evidence?"+new URLSearchParams({symbol,timeframe:"3m"});
      const r=await fetch(url);
      const invalid=await fetch(url.replace("3m","8m"));
      return {data:await r.json(),invalid:invalid.status};
    },symbol);
    assert.equal(checked.data.enabled,false);
    assert.equal(checked.data.rows.length,1);
    assert.equal(checked.data.rows[0].pairs,trial.result.diagnostic.n);
    assert.equal(checked.invalid,422);
    await details.locator("summary").first().click();
    await group.getByText("4h",{exact:true}).click();
    await page.waitForFunction(label=>document.body.innerText.includes(label+" 4h\nO "),symbol+" ·",{timeout:15000});
    const response=page.waitForResponse(r=>r.url().endsWith("/api/analyze"));
    await page.locator(".panel-head .vd-run").click();
    const plan=await (await response).json();
    assert.equal(plan.timeframe,"4h");
    assert.ok(plan.saved && plan.chosen===null);
    await page.locator(".tier-labels").getByText(plan.tier,{exact:true}).waitFor();
    await page.locator(".tier-counts").getByText(/Journal fingerprint/).waitFor();
    assert.ok((await page.locator(".vd-body").innerText()).includes("95% credible interval"));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.deepEqual(errors,[]);
    console.log(width,"11 intervals, verified evidence and invalid interval rejection");
    await page.close();
  }
} finally { await browser.close(); }
