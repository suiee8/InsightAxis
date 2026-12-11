import { LearningView } from "@/components/learning/LearningView";
import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";

export const metadata = pageMetadata("Learning", "Inspect recorded analysis dossiers, trade outcomes, and offline calibration evidence.");

export default function LearningPage() {
  return <div className="wrap-wide">
    <header className="page-intro"><PageTitle primary="Trade" accent="learning" animate={false} /></header>
    <LearningView />
  </div>;
}
