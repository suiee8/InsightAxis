import { appMode } from "@/server/mode";
import { internalFetch } from "@/server/token";

export async function GET(request: Request) {
  const mode=appMode();
  const query=new URL(request.url).search;
  if (query && query!=="?live=1") return new Response(null,{status:400});
  if (query) return Response.json({status:"live",mode},{headers:{"Cache-Control":"no-store"}});
  let ready=mode==="demo";
  if (!ready) {
    try {
      const url=new URL("/internal/ready",process.env.IA_INTERNAL_API_URL ?? "http://localhost:8000");
      const result=await internalFetch(fetch,url,{cache:"no-store",signal:AbortSignal.timeout(2500)});
      ready=result.ok && (await result.json()).ready===true;
    } catch { ready=false; }
  }
  return Response.json({status:ready?"ok":"unavailable",mode},{
    status:ready?200:503,headers:{"Cache-Control":"no-store"},
  });
}
