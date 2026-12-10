import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("Privacy", "How InsightAxis stores data and routes optional provider requests.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="Privacy" accent="policy" /></header>
    <h2>Local and private-host data</h2><p>The API stores saved verdicts, alerts, paper activity and AI configuration in server-side SQLite files. Market history is stored in DuckDB. In local mode the server runs on your machine. In private-host mode the operator controls the host and any backups.</p>
    <h2>Credentials and sign-in</h2><p>AI keys saved through Settings are encrypted before storage in the API’s SQLite database. The encryption key comes from the host environment or, in local mode, from a generated file in the server data directory. Removing a provider deletes its active saved key. Copies in backups follow the operator’s backup policy. Google sign-in uses short-lived, secure cookies. Google receives the information required to authenticate the account.</p>
    <h2>Optional services</h2><p>AI providers receive the material needed to answer a request. Browser Push stores the browser subscription endpoint and encryption parameters on the API server. Push services receive encrypted payloads and delivery metadata. Telegram receives the alert message if enabled. Disable delivery in Alerts and revoke browser permission to stop browser notifications.</p>
    <h2>Retention</h2><p>The app does not promise an automatic expiry period for saved research records or alert events. Remove records or subscriptions through the available controls, or contact your host operator about deletion and backups.</p>
    <Link href="/evidence">Review the evidence</Link>
  </div>;
}
