import type { ReactNode } from "react";
import { StarfieldEntrance } from "./Starfield";

export function PageTitle({
  primary, accent, id, className = "page-title", animate = true,
}: {
  primary: ReactNode;
  accent?: ReactNode;
  id?: string;
  className?: string;
  animate?: boolean;
}) {
  const titleKey = `${typeof primary === "string" ? primary : ""} ${typeof accent === "string" ? accent : ""}`;
  return (
    <h1 id={id} className={animate ? `${className} starfield-title` : className}>
      <span data-entrance-title>{primary}</span>
      {accent != null && <>{" "}<em data-entrance-title>{accent}</em></>}
      {animate && <StarfieldEntrance key={titleKey} />}
    </h1>
  );
}
