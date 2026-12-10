import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { Planner } from "./planner";

export const metadata = pageMetadata("Trade planner","Review and size a simulated trade plan using an unvalidated market read.");

export default function PlannerPage() {
  return <div className="wrap"><header className="page-intro"><PageTitle primary="Trade" accent="planner" />
    <p>Unvalidated decision support. Review a market read and save a simulated plan.</p></header><Planner /></div>;
}
