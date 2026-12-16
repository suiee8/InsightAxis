export function checkDeploymentKeys(auth:string,api:string|null,google:string) {
  if (new Set([auth,api,google]).size!==3 || google.length<16 ||
    [auth,api].some(value=>!value || value.length<32 || value.length>512 ||
      !/^[ -~]+$/.test(value) || value.trim()!==value || new Set(value).size<12 ||
      (value+value).slice(1,-1).includes(value) || /changeme|replace-me|example|password/i.test(value)))
    throw new Error("Supply distinct strong deployment credentials.");
}
