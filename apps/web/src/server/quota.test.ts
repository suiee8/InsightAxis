import { expect, it, vi } from "vitest";
import { permitRequest } from "./quota";
import { internalFetch } from "./token";

it("ignores spoofed forwarding headers and replenishes replay quota",()=>{
  vi.stubEnv("IA_TRUST_EDGE_IP","0");
  try {
    const hit=(id:number,now:number)=>permitRequest(new Request("http://localhost/api/replay",
      {method:"POST",headers:{"x-real-ip":"192.0.2."+id}}),now);
    for (let i=0;i<12;i++) expect(hit(i,100)).toBe(true);
    expect(hit(42,200)).toBe(false);
    expect(hit(42,60100)).toBe(true);
  } finally { vi.unstubAllEnvs(); }
});
it("sends unique signed envelopes without a bearer key",async()=>{
  vi.stubEnv("IA_API_TOKEN","synthetic".repeat(5));
  vi.stubEnv("IA_INTERNAL_API_URL","http://api:8000");
  try {
    const seen=new Set<string>();
    const send:typeof fetch=async (_,init)=>{
      const headers=new Headers(init?.headers);
      expect(headers.has("x-ia-token")).toBe(false);
      expect(headers.get("x-ia-signature")).toMatch(/^[a-f0-9]{64}$/);
      expect(init?.redirect).toBe("error");
      seen.add(headers.get("x-ia-nonce")!);
      return new Response();
    };
    for(let i=0;i<2;i++) await internalFetch(send,"http://api:8000/api/v1/time",{});
    expect(seen.size).toBe(2);
  } finally { vi.unstubAllEnvs(); }
});
