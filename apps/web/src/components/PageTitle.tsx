import type { ReactNode } from "react";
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
  return (
    <h1 id={id} className={animate ? `${className} starfield-title` : className}>
      <span>{primary}</span>{" "}
      <em>{accent}</em>
      {animate && <StarfieldEntrance />}
    </h1>
  );
}
