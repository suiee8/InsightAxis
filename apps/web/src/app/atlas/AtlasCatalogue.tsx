"use client";

import Link from "next/link";
import { useState } from "react";
import { ASSET_CLASSES, crystalSrc } from "@/lib/catalogue";

const FILTERS = ["All", "Real-time", "Delayed"] as const;
type Filter = (typeof FILTERS)[number];

export function AtlasCatalogue() {
  const [filter, setFilter] = useState<Filter>("All");
  const items = ASSET_CLASSES.filter((a) => filter === "All" || (filter === "Real-time" ? a.status === "live" : a.status === "delayed"));
  return (
    <section className="catalogue" aria-label="Asset classes">
      <div className="atlas-tools" data-build="panel">
        <div className="filter-list" role="group" aria-label="Filter by availability">
          {FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={f === filter} onClick={() => setFilter(f)}>
              {f}
            </button>
          ))}
        </div>
        <span className="count" aria-live="polite">
          {items.length} of {ASSET_CLASSES.length} asset classes
        </span>
      </div>
      <div className="specimen-grid">
        {items.map((a) => (
          <article className="card" data-build="card" key={a.slug}>
            <Link href={`/atlas/${a.slug}`} aria-label={`Inspect ${a.name}: ${a.statusNote}`}>
              <span className="card-code">{a.code}</span>
              <div className="card-art">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={crystalSrc(a.crystal)} alt="" width={580} height={580} draggable={false} loading="lazy" decoding="async" />
              </div>
              <div className="card-info">
                <h3>{a.name}</h3>
                <p>{a.kind}</p>
              </div>
            </Link>
            <span className="card-status badge" data-state={a.status === "live" ? "live" : a.status === "delayed" ? "delayed" : "planned"}>
              {a.status !== "planned" ? <span className="dot" aria-hidden="true" /> : null}
              {a.statusNote}
            </span>
          </article>
        ))}
      </div>
    </section>
  );
}
