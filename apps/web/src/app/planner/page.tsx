import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { Planner } from "./planner";
import { plannerExamples } from "@/server/planner-example";
import { ReplayExample } from "./replay-example";

export const metadata = pageMetadata("Trade planner","Review and size a simulated trade plan using an unvalidated market read.");

export default async function PlannerPage() {
  const reads = await plannerExamples();
  return <div className="wrap"><header className="page-intro"><PageTitle primary="Trade" accent="planner" />
    <p>Compare two daily closes or analyze a market and save a paper plan. All plans are unvalidated.</p>
  </header>
    {reads.length ? <ReplayExample reads={reads} /> : <p>Daily Binance candles are temporarily unavailable.</p>}
    <Planner />
  </div>;
}
