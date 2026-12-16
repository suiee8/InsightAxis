export default function Loading() {
  return <div className="facet-wrap view-loading" role="status">
    <span className="sr-only">Loading workspace</span>
    <div aria-hidden="true" className="skeleton" />
    <div aria-hidden="true" className="skeleton" />
    <div aria-hidden="true" className="skeleton" />
  </div>;
}
