import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("About InsightAxis", "InsightAxis is a local-first market charting, technical analysis and paper tracking workspace.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="About" accent="InsightAxis" /></header>
    <p>InsightAxis charts Bitcoin and Ethereum on Binance spot, plus gold and silver USDT perpetuals. It combines a deterministic chart engine and optional AI explanations with a ledger for paper plans.</p>
    <p>Built by Madhvik Panchal using Next.js, React, FastAPI, DuckDB, SQLite and TradingView Lightweight Charts.</p>
    <p><strong>Unvalidated: paper trading only.</strong> The research and replay archives describe observed results. The application does not place orders.</p>
    <Link href="/evidence">Review the evidence</Link>
  </div>;
}
