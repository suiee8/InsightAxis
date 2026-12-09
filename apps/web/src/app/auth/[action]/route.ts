import { NextResponse, type NextRequest } from "next/server";
import { appMode } from "@/server/mode";
import { finishLogin, LOGIN_COOKIE, privateConfig, SESSION_COOKIE, setHostCookie, startLogin } from "@/server/host-auth";

export async function GET(req: NextRequest, ctx: RouteContext<"/auth/[action]">) {
  if (appMode() !== "private-host") return new Response(null,{status:404});
  const config = privateConfig();
  const { action } = await ctx.params;
  if (action === "google") {
    const challenge = startLogin(config);
    const response = NextResponse.redirect(challenge.url);
    setHostCookie(response, LOGIN_COOKIE, challenge.ticket, 600);
    return response;
  }
  if (action !== "callback") return new Response(null,{status:404});
  const outcome = await finishLogin(req.nextUrl, req.cookies.get(LOGIN_COOKIE)?.value, config).catch(() => null);
  const response = NextResponse.redirect(new URL(outcome ? "/" : "/signin?refused=1", config.origin));
  setHostCookie(response, LOGIN_COOKIE, "", 0);
  if (outcome) setHostCookie(response, SESSION_COOKIE, outcome.token, outcome.maxAge);
  return response;
}
export async function POST(req: NextRequest, ctx: RouteContext<"/auth/[action]">) {
  if (appMode() !== "private-host" || (await ctx.params).action !== "signout") return new Response(null,{status:404});
  const config = privateConfig();
  if (req.headers.get("origin") !== config.origin) return new Response(null,{status:403});
  const response = NextResponse.redirect(new URL("/signin",config.origin),303);
  setHostCookie(response, SESSION_COOKIE, "", 0);
  return response;
}
