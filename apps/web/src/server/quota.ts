import { isIP } from "node:net";

// Private deployments may opt in only when the trusted ingress overwrites this header.
// Otherwise share a conservative limit across the ingress rather than trust browser input.
const buckets = new Map<string,{start:number; count:number}>();
export function permitRequest(req:Request, now=Date.now()):boolean {
  const supplied = req.headers.get("x-real-ip") ?? "";
  const peer = process.env.IA_TRUST_EDGE_IP === "1" && isIP(supplied) ? supplied : "shared";
  const job = req.method==="POST" && ["/api/replay","/api/evidence/replay","/api/v1/backtest"].includes(new URL(req.url).pathname);
  const key = (job?"job/":"http/")+peer;
  let bucket=buckets.get(key);
  if (!bucket || now-bucket.start>=60000) {
    if (buckets.size>=10000) {
      for (const [id,item] of buckets) if (now-item.start>=60000) buckets.delete(id);
      if (buckets.size>=10000) return false;
    }
    bucket={start:now,count:0};
    buckets.set(key,bucket);
  }
  return ++bucket.count <= (job?12:600);
}
