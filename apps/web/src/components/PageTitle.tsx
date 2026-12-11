import type { ReactNode } from "react";

export function PageTitle({
  primary, accent, id, className = "page-title",
}: {
  primary: ReactNode;
  accent: ReactNode;
  id?: string;
  className?: string;
}) {
  return <h1 id={id} className={className}>{primary} {accent}</h1>;
}
