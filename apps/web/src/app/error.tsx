"use client";
import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";

export default function PageError({ retry }: { retry: () => void }) {
  return <section className="wrap information-page" role="alert">
    <PageTitle primary="Page" accent="unavailable" />
    <p>InsightAxis could not load this view. Check the service status or try again.</p>
    <div className="project-actions">
      <button type="button" className="button primary" onClick={retry}>Try again</button>
      <Link className="button" href="/status">Service status</Link>
      <Link className="button" href="/">Dashboard</Link>
    </div>
  </section>;
}
