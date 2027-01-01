import { BullStage } from "@/components/BullStage";
import { Starfield } from "@/components/Starfield";
import { version } from "../../../package.json";
import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("About InsightAxis", "InsightAxis is a local-first market charting, technical analysis and paper tracking workspace.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <Starfield />
    <header className="page-intro"><PageTitle primary="About" accent="InsightAxis" /></header>
    <p>InsightAxis charts Bitcoin and Ethereum on Binance spot, plus gold and silver USDT perpetuals. It combines a deterministic chart engine and optional AI explanations with a ledger for paper plans.</p>
    <div className="intro-model"><BullStage /></div>
    <h2>What you can do</h2>
    <p>Compare charts, plan risk, review saved analyses and test ideas on historical prices. Use the planner to track practice trades without connecting an exchange account.</p>
    <p>Version {version} &middot; Built by Madhvik Panchal</p>
    <p><strong>Unvalidated: paper trading only.</strong> The research and replay archives describe observed results. The application does not place orders.</p>
    <Link href="/evidence">Review the evidence</Link>
  </div>;
}
