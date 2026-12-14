import {chromium} from "playwright-core";
import markets from "../../apps/api/src/insightaxis_api/market_registry.json" with {type:"json"};

const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3001";
const browser = await chromium.launch({channel:process.env.IA_BROWSER ?? "msedge"});
const failures = [];
async function probe({symbol}) {
  const page = await browser.newPage();
  page.on("pageerror", e => failures.push([symbol,e.message]));
  const events = new Map();
  page.on("websocket", socket => {
    if (!socket.url().endsWith("/ws/v1/live")) return;
    socket.on("framereceived", ({payload}) => {
      const m = JSON.parse(String(payload));
      if (m.type !== "bar" || !m.src_ts || Math.abs(Date.now()-m.src_ts)>30000) return;
      if (m.bar[2] < Math.max(m.bar[1],m.bar[4]) || m.bar[3] > Math.min(m.bar[1],m.bar[4])) return;
      events.get(m.id)?.add(m.src_ts);
    });
  });
  try {
    await page.goto(base+"/trading",{waitUntil:"domcontentloaded"});
    await page.locator('.wl-item[data-symbol="'+symbol+'"]').click();
    for (const tf of ["1m","3m","5m","15m","30m","1h","2h","4h","6h","12h","1d"]) {
      const id = "binance:"+symbol+":"+tf;
      const times = new Set();
      events.set(id,times);
      try {
        await page.getByRole("group",{name:"Timeframe",exact:true}).getByText(tf==="1d"?"1D":tf,{exact:true}).first().click();
        await page.waitForFunction(label=>document.body.innerText.includes(label+"\nO "),symbol+" · "+tf,{timeout:30000});
        const until = Date.now()+30000;
        while (times.size<2 && Date.now()<until) await page.waitForTimeout(250);
        if(times.size<2) throw Error("Fewer than two fresh exchange timestamps");
        await page.locator('[aria-label^="Binance feed"][data-state="live"]').first().waitFor({timeout:5000});
        console.log("LIVE",id,times.size,Math.max(...times));
      } catch(e) {
        console.log("FAIL",id,e.message.slice(0,100));
        failures.push([id,e.message.slice(0,100)]);
      }
      events.delete(id);
    }
  } finally { await page.close(); }
}
try {
  await Promise.all(markets.filter(m=>m.marketType==="perp").map(probe));
  console.log({failures});
  if(failures.length) process.exitCode = 1;
} finally { await browser.close(); }
