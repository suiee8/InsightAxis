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
  it("refuses file uploads and compressed JSON before parsing",async()=>{
    for(const type of ["multipart/form-data","application/zip","text/csv","application/octet-stream","application/json"]) {
      const headers=new Headers({"content-type":type});
      if(type==="application/json") headers.set("content-encoding","gzip");
      const candidate=new Request("http://localhost/api/analyze",{method:"POST",headers,body:"{}"});
      expect(await bounded(candidate)).toMatchObject({status:415});
      expect(candidate.bodyUsed).toBe(false);
    }
  });
  it("refuses private network downgrade before signing",async()=>{
    const transport=vi.fn();
    vi.stubEnv("APP_MODE","private-host");
    vi.stubEnv("IA_ENV","production");
    try {
      for(const base of ["http://api:8000","http://127.0.0.1:8000","https://api:8001"]){
        vi.stubEnv("IA_INTERNAL_API_URL",base);
        await expect(internalFetch(transport,base+"/internal/session",{})).rejects.toThrow();
      }
      expect(transport).not.toHaveBeenCalled();
      vi.stubEnv("IA_INTERNAL_API_URL","https://api:8000");
      await internalFetch(transport,"https://api:8000/internal/session",{});
      expect(transport).toHaveBeenCalledOnce();
    } finally { vi.unstubAllEnvs(); }
  });
  it("refuses untrusted destinations before sending credentials",async()=>{
    const transport=vi.fn();
    await expect(internalFetch(transport,"https://example.org/api/v1/time",{})).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });
});
