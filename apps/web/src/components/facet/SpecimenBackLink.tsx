"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FacetIcon } from "./FacetIcon";

export function SpecimenBackLink() {
  const value = useSearchParams().get("from");
  const from = value === "dashboard" || value === "collection" ? value : "atlas";
  return (
    <Link className="facet-back" href={from === "dashboard" ? "/" : `/${from}`}>
      <FacetIcon name={from === "dashboard" ? "grid" : from === "collection" ? "bookmark" : "atlas"} />
      Back to {from}
    </Link>
  );
}

export function AtlasBackLink() {
  return <Link className="facet-back" href="/atlas"><FacetIcon name="atlas" />Back to atlas</Link>;
}
