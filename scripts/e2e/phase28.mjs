import {chromium} from "playwright-core";
import assert from "node:assert/strict";

const host=process.env.IA_WEB_URL??"http://127.0.0.1:3001";
const browser=await chromium.launch({channel:process.env.IA_BROWSER??"msedge"});
try{
  for(const width of [1440,768,390]){
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(host+"/learning");
    const panel=page.getByRole("region",{name:"Autonomous learning"});
    await panel.getByText(/44 combinations/).waitFor({timeout:18000});
    assert.equal(await panel.locator("option").count(),44);
    await panel.locator("select").selectOption("XAGUSDT/4h");
    assert.ok((await panel.innerText()).includes("2026-12-12"));
    await panel.locator("select").selectOption("BTCUSDT/15m");
    await panel.getByText("Version history and sources").click();
    assert.ok((await panel.innerText()).includes("Binance USD-M daily receipts"));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"overflow "+width);
    if(width===1440){
      const response=page.waitForResponse(r=>r.url().endsWith("/automation/refresh"));
      await panel.getByText("Refresh historical data").click();
      assert.equal((await response).status(),200);
      const refused=await page.request.post(host+"/api/v1/learning/quant/automation/pause",{headers:{Origin:"https://example.invalid"},data:{}});
      assert.equal(refused.status(),403);
    }
    assert.deepEqual(errors,[]);
    console.log(width,"learning panel and 44 scopes verified");
    await page.close();
  }
}finally{await browser.close();}
