import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("Terms of use", "Terms for using the InsightAxis charting and paper-trading workspace.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="Terms" accent="of use" /></header>
    <p>Use the workspace for lawful charting, research and simulated trades. Keep provider credentials private and follow the terms of your exchange and any AI or notification provider.</p>
    <p>The service and data are provided as available. Delays, gaps, interrupted alerts and calculation errors can occur. Confirm market information and results independently before relying on it.</p>
    <p>Access to a privately hosted workspace is controlled by its operator. Misuse of another account or attempts to bypass access restrictions are prohibited.</p>
    <h2>Private workspaces</h2>
    <p>The workspace owner manages shared settings and saved research. Only upload information you are authorized to use. Keep an independent copy of records you need. The operator may suspend access for maintenance or to protect the service.</p>
    <h2>Notifications and decisions</h2>
    <p>Alerts and generated analyses may be inaccurate or arrive late. You remain responsible for your decisions. Report unexpected account activity to your host operator.</p>
    <Link href="/privacy">Privacy and data controls</Link> &middot; <Link href="/risk-disclaimer">Risk disclaimer</Link>
  </div>;
}
