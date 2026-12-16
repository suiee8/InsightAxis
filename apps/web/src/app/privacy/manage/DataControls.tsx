"use client";
import { useState } from "react";
import Link from "next/link";
import { browserData, clearBrowser } from "@/lib/privacy-storage";

const labels={
  browser:"CLEAR BROWSER",
  profile:"DELETE PROFILE",
  workspace:"CLEAR WORKSPACE DATA",
};
type Scope=keyof typeof labels;

function save(data:unknown) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=url;
  link.download="insightaxis-data.json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

async function post(path:string, confirmation?:string, body?:object) {
  const request=await fetch(path,{
    method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(25000),
    headers:{...(confirmation ? {"x-ia-confirm":confirmation} : {}),...(body ? {"content-type":"application/json"}:{})},
    body:body ? JSON.stringify(body) : undefined,
  });
  if(!request.ok) throw new Error([401,403].includes(request.status)?"verify":"failed");
  return request.status===204 ? null : request.json();
}

export function DataControls({hosted,owner}:{hosted:boolean;owner:boolean}) {
  const [scope,setScope]=useState<Scope|null>(null);
  const [phrase,setPhrase]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const choose=(next:Scope|null)=>{setScope(next);setPhrase("");setMessage("");};

  async function act(target:Scope|"export") {
    if (busy || (target!=="export" && phrase!==labels[target])) return;
    setBusy(true);
    setMessage("");
    try {
      if(target==="export") {
        const profile=hosted ? await post("/auth/personal-export") : null;
        const workspace=owner ? await post("/api/v1/privacy",undefined,{action:"export"}) : null;
        save({version:1,exportedAt:new Date().toISOString(),profile,workspace,browser:browserData(localStorage,sessionStorage)});
        setMessage("Download requested. Keep the JSON file private.");
      } else if(target==="browser") {
        if(hosted) await post("/auth/browser-clear",phrase);
        clearBrowser(localStorage,sessionStorage);
        choose(null);
        setMessage("Saved browser entries were cleared. Close other tabs to prevent them from saving old values again.");
      } else if(target==="workspace") {
        await post("/api/v1/privacy",undefined,{action:"clear",confirmation:phrase});
        choose(null);
        setMessage("Collection notes, tags, alert rules and server push registrations were cleared.");
      } else {
        await post("/auth/personal-delete",phrase);
        window.location.replace("/signin");
      }
    } catch(error) {
      setMessage(error instanceof Error && error.message==="verify"
        ? "Verify your identity again, then return to this page."
        : "Could not complete the request. Review your saved data before retrying. Some cleanup may have completed.");
    } finally {setBusy(false);}
  }

  const control=(name:Scope,title:string)=><div>
    <button type="button" className="button secondary" disabled={busy} onClick={()=>choose(name)}>{title}</button>
    {scope===name && <form onSubmit={event=>{event.preventDefault();void act(name);}}>
      <p>This cannot be undone. Type <strong>{labels[name]}</strong> to confirm.</p>
      <label>Confirmation <input autoComplete="off" disabled={busy} value={phrase}
        onChange={event=>setPhrase(event.target.value)} /></label>
      <p><button className="button danger" disabled={busy || phrase!==labels[name]}>Confirm removal</button>{" "}
      <button type="button" className="button secondary" disabled={busy} onClick={()=>choose(null)}>Cancel</button></p>
    </form>}
  </div>;

  return <>
    {hosted && <form action="/auth/verify-profile" method="post">
      <p>Verify with Google before downloading or removing data. Return here within five minutes.</p>
      <button className="button secondary" disabled={busy}>Verify identity</button>
    </form>}
    <h2>Download a copy</h2>
    <p>Includes this browser&apos;s saved entries{hosted && ", your account details and security activity summary"}
      {owner && ", collection notes, alert rules and provider labels"}. Credentials, subscription endpoints and research archives are excluded.</p>
    <button className="button primary" disabled={busy} onClick={()=>void act("export")}>Download JSON</button>
    <h2>This browser</h2>
    <p>Remove local journals, paper plans, drawings, chart preferences, alert read position and risk settings for this site. They may be shared across accounts in this browser. Close other tabs first. Manage push notifications separately in <Link href="/alerts">Alerts</Link>.</p>
    {control("browser","Clear saved browser data")}
    {owner && <>
      <h2>Owner workspace</h2>
      <p>Clear collection notes and tags, all alert rules and server push registrations across devices. Alert history, saved analyses, paper outcomes and research records stay intact. Remove providers and saved keys separately in <Link href="/settings/ai">AI settings</Link>.</p>
      {control("workspace","Clear notes and alerts")}
    </>}
    {hosted && <>
      <h2>My sign-in profile</h2>
      <p>Remove your server profile and revoke all your sessions. This leaves browser and workspace records intact. A hashed account binding prevents a reassigned email address from taking over the workspace. Signing in again with the same approved identity creates a new profile. Ask the operator to remove your access permanently.</p>
      {control("profile","Delete my profile")}
    </>}
    <p role="status" aria-live="polite">{busy?"Processing your request...":message}</p>
  </>;
}
