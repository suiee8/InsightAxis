import Link from "next/link";
import { PageTitle } from "./PageTitle";

export function PrivateFeature({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="wrap information-page">
      <header className="page-intro"><PageTitle primary={title} /></header>
      <section className="evidence-panel">
        <h2>Private workspace required</h2>
        <p>{children}</p>
        <Link href="/">View public markets</Link>
      </section>
    </div>
  );
}
