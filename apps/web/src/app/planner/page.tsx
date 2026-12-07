import { Planner } from "./planner";

export default function PlannerPage() {
  return <div className="wrap"><header className="page-intro"><h1 className="page-title">Trade planner</h1>
    <p>Unvalidated decision support. Review a market read and save a simulated plan.</p></header><Planner /></div>;
}
