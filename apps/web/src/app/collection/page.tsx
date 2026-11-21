import type { Metadata } from "next";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";

export const metadata: Metadata = { title: "Collection" };

const SECTIONS: { id: string; title: string; icon: IconName; empty: string; body: string; phase: string }[] = [
  {
    id: "analyses",
    title: "Saved analyses",
    icon: "bookmark",
    empty: "No saved analyses",
    body: "Save a verdict from the dashboard to keep its inputs, tool outputs and chart overlays here.",
    phase: "Phase 6",
  },
  {
    id: "layouts",
    title: "Layouts",
    icon: "grid",
    empty: "No saved layouts",
    body: "Chart layouts (1, 2 or 4 charts, drawings and indicator sets) can be saved and restored per symbol.",
    phase: "Phase 3",
  },
  {
    id: "ledger",
    title: "Verdict ledger",
    icon: "list",
    empty: "The ledger is empty",
    body: "Every verdict is recorded with its outcome (target, stop, invalidated or expired), so hit rate and calibration are measured, not claimed.",
    phase: "Phase 7",
  },
];

export default function CollectionPage() {
  return (
    <div className="wrap">
      <section className="page-intro">
        <div className="kicker">
          <Icon name="bookmark" />
          Saved work
        </div>
        <h1 id="page-title" className="page-title" data-build="title">
          <span data-sample>Your</span> <em data-sample>collection</em>
        </h1>
        <p>Saved analyses, layouts and the verdict ledger. Everything here stays on your own machine.</p>
      </section>
      {SECTIONS.map((s) => (
        <section className="section" aria-labelledby={`${s.id}-title`} key={s.id}>
          <div className="section-heading" data-build="panel">
            <h2 id={`${s.id}-title`}>{s.title}</h2>
            <span className="badge" data-state="planned">
              {s.phase}
            </span>
          </div>
          <div className="empty" data-build="panel">
            <Icon name={s.icon} />
            <h3>{s.empty}</h3>
            <p>{s.body}</p>
            {s.id === "analyses" ? (
              <Link className="button primary" href="/">
                <Icon name="grid" />
                Open dashboard
              </Link>
            ) : null}
          </div>
        </section>
      ))}
    </div>
  );
}
