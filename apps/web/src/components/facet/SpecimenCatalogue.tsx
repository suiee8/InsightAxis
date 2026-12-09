"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";
import { FacetIcon } from "./FacetIcon";
import { type Specimen, specimenCode, specimenPath, specimenPicture, specimens } from "./specimens";

const storageKey = "facet.collection.v1";
const changeEvent = "facet:collection";
const empty = "[]";
let temporary: string | undefined;

function readCollection() {
  if (temporary !== undefined) return temporary;
  try { return localStorage.getItem(storageKey) ?? empty; }
  catch { return empty; }
}

function subscribe(change: () => void) {
  window.addEventListener(changeEvent, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(changeEvent, change);
    window.removeEventListener("storage", change);
  };
}

function parseCollection(value: string): number[] {
  try {
    const entries: unknown = JSON.parse(value);
    if (Array.isArray(entries)) {
      return [...new Set(entries.filter((index): index is number => Number.isInteger(index) && index >= 0 && index < specimens.length))];
    }
  } catch { /* A corrupt preference is treated as empty. */ }
  return [];
}

function useCollection() {
  return parseCollection(useSyncExternalStore(subscribe, readCollection, () => empty));
}

export function SpecimenBookmark({ specimen, detail = false, onRemove }: {
  specimen: Specimen;
  detail?: boolean;
  onRemove?: () => void;
}) {
  const collection = useCollection();
  const index = specimens.findIndex(form => form.id === specimen.id);
  const selected = collection.includes(index);
  const label = selected ? `Remove ${specimen.name} from collection` : `Save ${specimen.name} to collection`;

  function toggle() {
    const latest = parseCollection(readCollection());
    const removing = latest.includes(index);
    const value = JSON.stringify(removing ? latest.filter(item => item !== index) : [...latest, index]);
    try {
      localStorage.setItem(storageKey, value);
      temporary = undefined;
    } catch {
      temporary = value;
    }
    if (removing) onRemove?.();
    const announcement = document.getElementById("announce");
    if (announcement) announcement.textContent = `${specimen.name} ${removing ? "removed from collection" : "saved"}.`;
    window.dispatchEvent(new Event(changeEvent));
  }

  const className = detail ? `facet-button ${selected ? "facet-secondary" : "facet-primary"}` : "facet-bookmark";
  return (
    <button type="button" className={className} data-build={detail ? "control" : undefined}
      aria-pressed={selected} aria-label={label} title={detail ? undefined : label} onClick={toggle}>
      <FacetIcon name={selected ? "saved" : "bookmark"} />
      {detail && <span>{selected ? "Saved to collection" : "Save to collection"}</span>}
    </button>
  );
}

export function SpecimenCards({ entries, dashboard = false, onRemove }: {
  entries: readonly Specimen[];
  dashboard?: boolean;
  onRemove?: () => void;
}) {
  return (
    <div className={`facet-specimen-grid${dashboard ? " facet-dashboard-grid" : ""}`}>
      {entries.map(specimen => (
        <article className="facet-card" data-build="card" key={specimen.id}>
          <Link href={specimenPath(specimen.id, dashboard ? "dashboard" : onRemove ? "collection" : undefined)} aria-label={`Inspect ${specimen.name}`}>
            <span className="facet-card-code">{specimenCode(specimen.id)}</span>
            <div className="facet-card-art">
              <Image src={specimenPicture(specimen.id)} width={580} height={580} alt="" draggable={false} unoptimized />
            </div>
            <div className="facet-card-info">
              <h3>{specimen.name}</h3><p>{specimen.kind}</p>
            </div>
          </Link>
          <SpecimenBookmark specimen={specimen} onRemove={onRemove} />
        </article>
      ))}
    </div>
  );
}

const filters = ["All", "Clusters", "Solids", "Arrays"] as const;
export function SpecimenCatalogue() {
  const [filter, setFilter] = useState<(typeof filters)[number]>("All");
  const entries = specimens.filter(form => filter === "All" || form.family === filter);

  return (
    <section className="facet-catalogue" aria-label="Specimen catalogue">
      <div className="facet-atlas-tools" data-build="panel">
        <div className="facet-filter-list" role="group" aria-label="Filter by form">
          {filters.map(item => <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}
        </div>
        <span className="facet-count" role="status">{entries.length} of {specimens.length} forms</span>
      </div>
      <SpecimenCards entries={entries} />
    </section>
  );
}

export function SavedSpecimens() {
  const saved = useCollection();
  const region = useRef<HTMLElement>(null);
  const entries = saved.flatMap(index => specimens[index] ?? []);

  return (
    <section className="facet-catalogue" aria-label="Saved specimens" ref={region} tabIndex={-1}>
      <div className="facet-saved-tools"><span className="facet-count" role="status">{entries.length} saved</span></div>
      {entries.length ? <SpecimenCards entries={entries} onRemove={() => region.current?.focus({ preventScroll: true })} /> : (
        <div className="facet-empty" data-build="panel">
          <FacetIcon name="bookmark" />
          <h2>No saved specimens</h2>
          <p>Use the bookmark on any specimen to keep it here.</p>
          <Link className="facet-button facet-primary" href="/atlas"><FacetIcon name="grid" />Browse atlas</Link>
        </div>
      )}
    </section>
  );
}
