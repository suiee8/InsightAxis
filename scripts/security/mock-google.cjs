// Loaded only by the disposable CI server. Never ship this file in a runtime image.
const crypto = require("node:crypto");
if (process.env.APP_ORIGIN!=="https://127.0.0.1:18443" || process.env.GOOGLE_CLIENT_ID!=="fixture")
  throw Error("Only the isolated login harness may load this module.");
const { publicKey,privateKey }=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
const native=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=typeof input==="string"?input:input.url??String(input);
  if (url==="https://www.googleapis.com/oauth2/v3/certs")
    return Response.json({keys:[{...publicKey.export({format:"jwk"}),kid:"fixture",alg:"RS256",use:"sig"}]});
  if (url==="https://oauth2.googleapis.com/token") {
    const params=new URLSearchParams(await new Request(input,init).text());
    const [nonce,challenge]=String(params.get("code")).split(".");
    if (crypto.createHash("sha256").update(params.get("code_verifier")??"").digest("base64url")!==challenge)
      return new Response(null,{status:403});
    const iat=Math.floor(Date.now()/1000);
    const token=encode({alg:"RS256",kid:"fixture"})+"."+encode({
      nonce,iss:"https://accounts.google.com",aud:"fixture",sub:"test-owner",auth_time:iat,iat,exp:iat+90,
      email:"owner@example.test",email_verified:true,
    });
    const signature=crypto.sign("sha256",Buffer.from(token),privateKey).toString("base64url");
    return Response.json({id_token:token+"."+signature});
  }
  if (!url.startsWith("http://127.0.0.1:18000/")) throw Error("External call blocked in CI");
  return native(input,init);
};
