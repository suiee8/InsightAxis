import { z } from "zod";

const market = {
  venue: z.string().regex(/^[a-z0-9]{2,20}$/),
  symbol: z.string().max(40).regex(/^\^?[A-Z0-9][A-Z0-9./:=_&-]*$/),
  timeframe: z.enum(["1m","3m","5m","15m","30m","1h","2h","4h","6h","12h","1d"]),
};
const bodies: Record<string,z.ZodType> = {
  "/api/v1/privacy": z.union([
    z.strictObject({action:z.literal("export")}),
    z.strictObject({action:z.literal("clear"),confirmation:z.literal("CLEAR WORKSPACE DATA")}),
  ]),
  "/api/analyze": z.strictObject({...market, paperPlan:z.boolean().optional(),
    policy:z.record(z.string().max(40),z.number().positive().max(1e9)).optional()}),
  "/api/chat": z.strictObject({verdictId:z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
    messages:z.array(z.strictObject({role:z.enum(["assistant","user"]),content:z.string().min(1).max(32000)})).min(1).max(100)}),
  "/api/replay": z.strictObject({...market,bars:z.int().positive().max(400).optional(),
    fee_bps:z.number().min(0).max(500).optional(),slippage_bps:z.number().min(0).max(500).optional(),
    mtf_source:z.enum(["own","resampled"]).optional()}),
  "/api/evidence/replay": z.strictObject(market),
  "/api/phase12": z.strictObject({action:z.enum(["start-default-paper","pause-default-paper"])}),
};
const queries: Record<string,z.ZodType> = {
  "/api/evidence/replay": z.strictObject(market),
  "/api/phase12": z.strictObject({scope:z.string().max(120).optional(),export:z.literal("csv").optional(),
    view:z.enum(["summary","collection","reference","evidence"]).optional()}),
};

function reject(status:number) {
  return Response.json({detail:"Invalid request."},{status,headers:{"cache-control":"no-store"}});
}

/** Limit the stream before JSON parsing, including when Content-Length is absent. */
export async function bounded(req:Request):Promise<Response|Request> {
  const url=new URL(req.url);
  const path=url.pathname;
  const query=url.searchParams;
  if (url.search.length>8192 || query.size>32 || new Set(query.keys()).size!==query.size) return reject(400);
  if (req.method==="GET" && queries[path]) {
    if (!queries[path].safeParse(Object.fromEntries(query)).success) return reject(422);
  } else if ((bodies[path] || path==="/api/system-status") && query.size) return reject(422);
  if (!req.body) return req;
  if (["DELETE","GET","HEAD"].includes(req.method) || req.headers.has("content-encoding") ||
      req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json") return reject(415);
  const max=bodies[path]?128000:1500000;
  if (Number(req.headers.get("content-length"))>max) return reject(413);
  const reader=req.body.getReader();
  const timer=AbortSignal.timeout(10000);
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  timer.addEventListener("abort",cancel,{once:true});
  try {
    const parts:Buffer[]=[];
    let size=0;
    while(true) {
      const {value,done}=await reader.read();
      if (timer.aborted) return reject(408);
      if (done) break;
      size+=value.length;
      if(size>max || parts.length>=4096) {cancel();return reject(413);}
      parts.push(Buffer.from(value));
    }
    const body=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts));
    if (bodies[path] && !bodies[path].safeParse(JSON.parse(body)).success) return reject(422);
    return new Request(req.url,{method:req.method,headers:req.headers,body,signal:req.signal});
  } catch { return reject(400); }
  finally {timer.removeEventListener("abort",cancel);}
}
