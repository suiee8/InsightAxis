// Local browser-equivalent E2E requests. Never discover or forward signing material.
export const nativeFetch = globalThis.fetch;
export function authFetchFor(api) {
  const base = new URL(process.env.IA_WEB_URL ?? "http://127.0.0.1:3000");
  if (!["127.0.0.1","localhost","[::1]"].includes(base.hostname) || base.protocol!=="http:") {
    throw Error("Use an isolated loopback web fixture.");
  }
  globalThis.fetch = (url, init = {}) => {
    const target = new URL(url);
    if (target.origin !== new URL(api).origin) return nativeFetch(url,init);
    target.protocol = base.protocol;
    target.host = base.host;
    target.pathname = target.pathname.replace(/^\/api\/v1\/ai\//,"/api/ai/");
    const headers = new Headers(init.headers);
    headers.set("origin",base.origin);
    return nativeFetch(target,{...init,headers,redirect:"error"});
  };
}
