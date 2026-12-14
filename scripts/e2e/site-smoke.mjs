import {chromium} from "playwright-core";
import {readdirSync,existsSync} from "node:fs";
const app = "apps/web/src/app/";
const pages = ["","settings/ai",...readdirSync(app).filter(name=>existsSync(app+name+"/page.tsx"))];
const base = process.env.IA_WEB_URL ?? "http://127.0.0.1:3001";
const browser = await chromium.launch({channel:process.env.IA_BROWSER ?? "msedge"});
try {
  const page = await browser.newPage();
  page.on("pageerror", e=>{console.error("ERROR",e.message.slice(0,130));process.exitCode=1;});
  page.on("response", r=>{
    if(r.status()>=400) console.log("HTTP",r.status(),new URL(r.url()).pathname);
  });
  for (const path of pages) {
    try {
      const r = await page.goto(base+"/"+path,{waitUntil:"domcontentloaded",timeout:30000});
      await page.waitForTimeout(1000);
      const body = await page.locator("body").innerText();
      if(!r.ok() || body.length<20 || /Application error|Internal Server Error|This page could not be found/.test(body)) throw Error("Invalid page");
      console.log("PAGE",path||"/",r.status(),body.length);
    } catch(e) { console.log("FAIL",path,e.message.slice(0,120));process.exitCode=1; }
  }
} finally { await browser.close(); }
