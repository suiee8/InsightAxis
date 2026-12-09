import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import { FacetIcon } from "./FacetIcon";
import { type Specimen, specimenCode, specimenPath, specimenPicture, specimens } from "./specimens";

const fragments = [
  [11, 38, 16, -24, .76, "04"], [75, 10, 19, 28, .85, "04"], [86, 38, 8, -71, .69, "02"],
  [17, 70, 9, 49, .79, "02"], [79, 74, 13, -28, .72, "04"], [64, 86, 7, 18, .60, "02"],
  [25, 20, 6, 38, .69, "02"],
] as const;

export function SpecimenStage({ specimen, detail = false }: { specimen: Specimen; detail?: boolean }) {
  const hint = <span className={detail ? "facet-rotate-hint facet-inspect-hint" : "facet-rotate-hint"}>
    <FacetIcon name="rotate" />Drag to rotate
  </span>;

  return (
    <div className="facet-specimen-stage" data-build="stage" data-facet-stage={specimens.findIndex(form => form.id === specimen.id)}>
      <div className="facet-space-window" tabIndex={0} role="group" aria-label={`Rotate ${specimen.name}`} aria-describedby="facet-orbit-help">
        <canvas className="facet-orbits" aria-hidden="true" />
        {fragments.map(([left, top, size, rotation, alpha, id]) => (
          <Image key={left} className="facet-debris" src={specimenPicture(id)} width={size} height={size}
            alt="" aria-hidden="true" draggable={false} unoptimized
            style={{
              "--l": `${left}%`, "--t": `${top}%`, "--s": `${size}px`, "--r": `${rotation}deg`,
              "--a": alpha, "--depth": (size / 12).toFixed(2),
            } as CSSProperties}
          />
        ))}
        <Image className="facet-poster" src={specimenPicture(specimen.id)} alt={`Three-dimensional rendering of ${specimen.name}`}
          draggable={false} width={580} height={580} preload unoptimized />
      </div>
      <span className="sr-only" id="facet-orbit-help">
        Drag or use the arrow keys to rotate. Press Home to reset orientation and zoom.
        {detail ? " Use plus and minus to zoom." : ""}
      </span>
      {detail ? <>
        {hint}
        <div className="facet-toolbar">
          <div className="facet-mode-options" role="group" aria-label="Surface display">
            <button type="button" data-mode="solid" aria-pressed="true">Solid</button>
            <button type="button" data-mode="wire" aria-pressed="false">Wireframe</button>
          </div>
          <div className="facet-zoom-tools">
            <button type="button" className="facet-tool" data-zoom="-.15" aria-label="Zoom out" title="Zoom out"><FacetIcon name="minus" /></button>
            <button type="button" className="facet-tool" data-zoom=".15" aria-label="Zoom in" title="Zoom in"><FacetIcon name="plus" /></button>
            <button type="button" className="facet-tool" data-reset="" aria-label="Reset view" title="Reset view"><FacetIcon name="reset" /></button>
          </div>
        </div>
      </> : (
        <div className="facet-stage-caption-bar">
          <Link className="facet-stage-caption" href={specimenPath(specimen.id, "dashboard")} aria-label={`Inspect ${specimen.name}`}>
            <span className="facet-stage-code">{specimenCode(specimen.id)}</span>
            <span className="facet-caption-name">{specimen.name}</span>
          </Link>
          {hint}
        </div>
      )}
    </div>
  );
}
