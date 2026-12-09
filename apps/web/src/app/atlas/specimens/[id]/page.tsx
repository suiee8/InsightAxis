import type { Metadata } from "next";
import { Suspense } from "react";
import { AtlasBackLink, SpecimenBackLink } from "@/components/facet/SpecimenBackLink";
import { notFound } from "next/navigation";
import { FacetIcon } from "@/components/facet/FacetIcon";
import { SpecimenBookmark } from "@/components/facet/SpecimenCatalogue";
import { SpecimenStage } from "@/components/facet/SpecimenStage";
import { specimenCode, specimens } from "@/components/facet/specimens";

type Props = PageProps<"/atlas/specimens/[id]">;

export function generateStaticParams() {
  return specimens.map(({ id }) => ({ id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const specimen = specimens.find(form => form.id === id);
  if (!specimen) notFound();
  return { title: specimen.name, description: specimen.description };
}

export default async function SpecimenPage({ params }: Props) {
  const { id } = await params;
  const specimen = specimens.find(form => form.id === id);
  if (!specimen) notFound();
  const [first, rest] = specimen.name.split(" ");

  return (
    <section className="facet-wrap facet-inspector">
      <Suspense fallback={<AtlasBackLink />}><SpecimenBackLink /></Suspense>
      <div className="facet-inspector-layout">
        <div className="facet-specimen-copy">
          <div className="facet-kicker"><FacetIcon name="cube" />{specimenCode(specimen.id)} / {specimen.family}</div>
          <h1 className="facet-specimen-title" data-build="title"><span data-sample>{first}</span>{" "}<em data-sample>{rest}</em></h1>
          <p className="facet-body-copy">{specimen.description}</p>
          <SpecimenBookmark specimen={specimen} detail />
        </div>
        <SpecimenStage specimen={specimen} detail />
        <dl className="facet-facts" data-build="panel">
          <div><dt>Formation</dt><dd>{specimen.kind}</dd></div>
          <div><dt>Crystal pieces</dt><dd>{specimen.pieces}</dd></div>
        </dl>
      </div>
    </section>
  );
}
