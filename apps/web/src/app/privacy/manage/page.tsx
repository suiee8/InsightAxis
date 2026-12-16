import Link from "next/link";
import { cookies } from "next/headers";
import { PageTitle } from "@/components/PageTitle";
import { SESSION_COOKIE } from "@/server/host-auth";
import { appMode } from "@/server/mode";
import { command } from "@/server/session";
import { DataControls } from "./DataControls";

export const metadata={title:"Manage my data",robots:{index:false,follow:false}};

export default async function ManageData() {
  const mode=appMode();
  const handle=mode==="private-host" ? (await cookies()).get(SESSION_COOKIE)?.value : undefined;
  const profile=handle && /^[A-Za-z0-9_-]{43}$/.test(handle) ? await command("check",{handle}) : null;
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="Manage" accent="my data" /></header>
    {mode==="demo" ? <p>Demo mode has no private account or writable workspace.</p> :
      mode==="private-host" && !profile ? <p><Link href="/signin">Sign in</Link> to manage your data.</p> :
      <DataControls hosted={mode==="private-host"} owner={mode==="local" || !!profile?.owner} />}
    <p><Link href="/privacy">Privacy and retention</Link></p>
  </div>;
}
