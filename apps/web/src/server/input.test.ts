import { describe, it, expect, vi } from "vitest";
import { bounded } from "./input";
import { internalFetch } from "./token";

const request=(data:unknown)=>new Request("http://localhost/api/analyze",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data),
});
describe("web API boundary",()=>{
  it("rejects unexpected fields and preserves the original valid body",async()=>{
    const data={venue:"binance",symbol:"BTC/USDT",timeframe:"4h"};
    expect(await (await bounded(request(data))).json()).toEqual(data);
    expect(await bounded(request({...data,extra:true}))).toMatchObject({status:422});
    expect(await bounded(request({...data,paperPlan:"false"}))).toMatchObject({status:422});
    expect(await bounded(request("a".repeat(130000)))).toMatchObject({status:413});
  });
  it("refuses untrusted destinations before sending credentials",async()=>{
    const transport=vi.fn();
    await expect(internalFetch(transport,"https://example.org/api/v1/time",{})).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
});
