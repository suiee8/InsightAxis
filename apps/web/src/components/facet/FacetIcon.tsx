type IconName = "grid" | "atlas" | "star" | "bookmark" | "saved" | "cube" | "plus" | "minus" | "reset" | "list";

export function FacetIcon({ name }: { name: IconName }) {
  return <canvas data-facet-icon={name} aria-hidden="true" />;
}
