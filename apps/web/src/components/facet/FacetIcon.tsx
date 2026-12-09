type IconName = "facet" | "wave" | "still" | "grid" | "atlas" | "star" | "bookmark" | "saved" | "rotate" | "cube" | "plus" | "minus" | "reset" | "list";

export function FacetIcon({ name }: { name: IconName }) {
  return <canvas data-facet-icon={name} aria-hidden="true" />;
}
