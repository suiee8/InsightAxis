import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { Planner } from "./planner";
import { plannerExamples } from "@/server/planner-example";
import { ReplayExample } from "./replay-example";

export const metadata = pageMetadata("Trade planner","Inspect archived scenarios and current data availability.");

export default async function PlannerPage() {
  const reads = await plannerExamples();
  return <div className="wrap"><header className="page-intro"><PageTitle primary="Trade" accent="planner" />
    <p>No rule qualified for a live call. The examples below are historical simulations. The journal retains previously saved paper notes.</p>
  </header>
    {reads.length ? <ReplayExample reads={reads} /> : <p>Daily Binance candles are temporarily unavailable.</p>}
    <Planner />
  </div>;
}
