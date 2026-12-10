"use client";

import { useRef, type ReactNode } from "react";
import { StarfieldEntrance } from "./Starfield";

export function PageTitle({
  primary, accent, id, className = "page-title", animate = true,
}: {
  primary: ReactNode;
  accent: ReactNode;
  id?: string;
  className?: string;
  animate?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <h1 ref={heading} id={id} className={className}>
      <span data-entrance-title>{primary}</span>{" "}
      <em data-entrance-title>{accent}</em>
      {animate && <StarfieldEntrance heading={heading} />}
    </h1>
  );
}
