import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { pageMetadata } from "@/lib/site-metadata";
export const metadata = pageMetadata("Privacy", "How InsightAxis stores data and routes optional provider requests.");
export default function InformationPage() {
  return <div className="wrap information-page">
    <header className="page-intro"><PageTitle primary="Privacy" accent="policy" /></header>
    <p>InsightAxis uses essential sign-in and verification cookies on private hosts. It has no built-in advertising or analytics trackers. The public demo serves a reviewed snapshot without a private account.</p>
    <p><Link className="button secondary" href="/privacy/manage">Manage my data</Link></p>
    <h2>Local and private-host data</h2><p>The API stores saved verdicts, alerts, paper activity and AI configuration in server-side SQLite files. Market history is stored in DuckDB. In local mode the server runs on your machine. In private-host mode the operator controls the host and any backups.</p>
    <h2>Credentials and sign-in</h2><p>AI keys saved through Settings are encrypted before storage in the API’s SQLite database. The encryption key comes from the host environment or, in local mode, from a generated file in the server data directory. Removing a provider deletes its active saved key. Copies in backups follow the operator’s backup policy. Google sign-in uses short-lived, secure cookies. Google receives the information required to authenticate the account.</p>
    <h2>Optional services</h2><p>AI providers receive the material needed to answer a request. Browser Push stores the browser subscription endpoint and encryption parameters on the API server. Push services receive encrypted payloads and delivery metadata. Telegram receives the alert message if enabled. Disable delivery in Alerts and revoke browser permission to stop browser notifications.</p>
    <h2>Browser storage and sharing</h2>
    <p>Chart settings, drawings, paper plans and manual journal entries use this browser&apos;s site storage. The risk calculator uses tab storage. People sharing a browser profile may see these entries. Signing out can clear site storage. Download a copy first. Browser market streams connect directly to exchange services, which receive connection information such as your network address.</p>
    <h2>Access and removal</h2>
    <p>Use Manage my data to download a JSON copy or remove specific records. Private accounts require recent Google verification. The host stores the approved email and Google account identifier. Profile deletion revokes sessions and removes that registration. A hashed identity binding remains to protect the workspace. Contact the operator who invited you for allow-list changes, access to older records or backup-related requests.</p>
    <h2>Retention</h2><p>The app does not promise an automatic expiry period for saved research records or alert events. Remove records or subscriptions through the available controls, or contact your host operator about deletion and backups.</p>
    <p>Sessions expire after 30 minutes of inactivity or eight hours at most. The private host records security events with a pseudonymous identifier. Profile removal disconnects current audit entries from that identifier. Operators review audit records and backup retention separately. Deleting a profile does not delete the shared research history, prior downloads or records held by other providers.</p>
    <Link href="/terms">Terms of use</Link> &middot; <Link href="/risk-disclaimer">Risk disclaimer</Link>
  </div>;
}
