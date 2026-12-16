import { NextResponse, type NextRequest } from "next/server";
import { appMode } from "@/server/mode";
import { finishLogin, LOGIN_COOKIE, privateConfig, readTicket, SESSION_COOKIE, setHostCookie, startLogin } from "@/server/host-auth";
import { command, sessionHandle, trustedWrite } from "@/server/session";

type Context=RouteContext<"/auth/[action]">;
const missing=()=>new Response(null,{status:404});
function go(path:string) {
  const response=NextResponse.redirect(new URL(path,privateConfig().origin),303);
  response.headers.set("Cache-Control","no-store");
  response.headers.set("Referrer-Policy","no-referrer");
  return response;
}

export async function GET(req:NextRequest,ctx:Context) {
  if (appMode()!=="private-host" || (await ctx.params).action!=="callback") return missing();
  const config=privateConfig();
  const cookie=req.cookies.get(LOGIN_COOKIE)?.value;
  const ticket=readTicket(cookie,config);
  const handle=ticket?.step ? sessionHandle(req) : "";
  const params=req.nextUrl.searchParams;
  const valid=ticket?.kind==="login" && params.getAll("state").length===1 &&
    params.get("state")===ticket.state && params.getAll("code").length===1 && !params.has("error");
  const consumed=valid && await command("consume",{state:ticket.state,handle});
  const claims=consumed && consumed.receipt && await finishLogin(req.nextUrl,cookie,config).catch(()=>null);
  const issued=claims && consumed && await command("issue",{...claims,receipt:consumed.receipt,handle});
  if (!issued) await command("failure",{});
  const response=go(issued ? (ticket?.step ? "/settings/ai" : "/") :
    ticket?.step ? "/signin?refused=fresh" : "/signin?refused=identity");
  setHostCookie(response,LOGIN_COOKIE,"",0);
  if (issued && issued.token && issued.maxAge) setHostCookie(response,SESSION_COOKIE,issued.token,issued.maxAge);
  return response;
}

export async function POST(req:NextRequest,ctx:Context) {
  if (appMode()!=="private-host") return missing();
  if (!trustedWrite(req)) return new Response(null,{status:403});
  const {action}=await ctx.params;
  const handle=sessionHandle(req);
  if (action==="google" || action==="verify") {
    const step=action==="verify";
    if (step && !handle) return go("/signin");
    const login=startLogin(privateConfig(),step);
    if (!await command("begin",{state:login.state,handle:step?handle:""})) return go("/signin?refused=busy");
    const response=NextResponse.redirect(login.url,303);
    response.headers.set("Cache-Control","no-store");
    setHostCookie(response,LOGIN_COOKIE,login.ticket,600);
    return response;
  }
  if (action==="export") {
    const allowed=handle && await command("export",{handle});
    return new Response(null,{status:allowed?204:403,headers:{"Cache-Control":"no-store"}});
  }
  if (!["signout","everywhere","renew"].includes(action)) return missing();
  const result=handle && await command(action==="signout"?"logout":action,{handle});
  if (!result) return new Response(null,{status:401});
  if (action==="renew") {
    const response=new NextResponse(null,{status:204,headers:{"Cache-Control":"no-store"}});
    if (result.token && result.maxAge) setHostCookie(response,SESSION_COOKIE,result.token,result.maxAge);
    return response;
  }
  const response=go("/signin");
  setHostCookie(response,SESSION_COOKIE,"",0);
  setHostCookie(response,LOGIN_COOKIE,"",0);
  response.headers.set("Clear-Site-Data", '"cache", "storage"');
  return response;
}
