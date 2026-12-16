"use client";
import Link from "next/link";
import { useEffect } from "react";

export function AccountControls() {
  useEffect(()=>{
    let last=Date.now();
    const renew=()=>{
      if (Date.now()-last<60_000 || document.hidden) return;
      last=Date.now();
      void fetch("/auth/renew",{method:"POST",cache:"no-store"}).catch(()=>undefined);
    };
    window.addEventListener("pointerdown",renew);
    window.addEventListener("keydown",renew);
    return ()=>{
      window.removeEventListener("pointerdown",renew);
      window.removeEventListener("keydown",renew);
    };
  },[]);
  return <details><summary>Account</summary>
    <Link href="/privacy/manage">Manage my data</Link>
    <form action="/auth/verify" method="post"><button type="submit">Verify identity</button></form>
    <form action="/auth/signout" method="post"><button type="submit">Sign out</button></form>
    <form action="/auth/everywhere" method="post"><button type="submit">Sign out everywhere</button></form>
  </details>;
}
