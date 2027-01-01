import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { asOf, ReplayView, type History } from "./ScenarioReplay";

describe("historical setup replay",()=>{
  for(const market of ["BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT"]) for(const width of [240,1440]){
    const data:History=JSON.parse(readFileSync(`public/replay/${market}-${width}.json`,"utf8"));
    it(`${market} ${width} bounds, confirmations and settlements`,()=>{
      expect(data.bars.at(-1)![0]).toBe(29977920);
      expect(data.points.every(p=>p[0]<=p[1] && p[1]<=29977920)).toBe(true);
      const e=data.events[0]!;
      const i=data.bars.findIndex(b=>b[0]===e[0]);
      const before=asOf(data,data.bars[i-1]!);
      expect(before.rows.every(r=>r.count===0)).toBe(true);
      expect(before.points.every(p=>p[1]<e[0])).toBe(true);
      const row=asOf(data,data.bars[i]!).rows[e[1]]!;
      expect(row.trigger).toBe(e[2]);
      expect(row.stop).toBeNull();
      expect(row.net).toBe("—");
      const settled=asOf(data,data.bars.find(b=>b[0]>=e[4])!).rows[e[1]]!;
      expect(settled.n).toBe(1);
      expect(settled.net).toBe(e[5]!.toFixed(2));
      const html=renderToStaticMarkup(createElement(ReplayView,{data}));
      expect(html.match(/Not validated/g)).toHaveLength(6);
      expect(html).not.toMatch(/confidence|\bbuy\b|\bsell\b/i);
      expect(html).toContain("Outside scoring window");
    });
  }
});
