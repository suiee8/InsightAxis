import { appMode } from "@/server/mode";
import { Phase6Evidence } from "@/components/Phase6Evidence";
import GradientText from "@/components/react-bits/GradientText";
import { PageTitle } from "@/components/PageTitle";
import { pageMetadata } from "@/lib/site-metadata";
import { Phase12Evidence } from "@/components/phase12/Phase12Evidence";
import { WorkspaceDisclosure } from "@/components/WorkspaceDisclosure";

export const metadata = pageMetadata("Trading evidence","Review archived benchmarks, replay costs, and verified market-data coverage.");

const glossary = {
  "R": "The distance from entry to the initial stop is one unit of risk. A result of −1 R loses that amount before any other specified adjustment.",
  "Gross and net": "Gross R is the result before fees and slippage. Net R is what remains after those costs.",
  "Wilson interval": "A range for a win proportion that accounts for the number of trades. Small samples give less precise ranges.",
  "Bootstrap interval": "A range from repeatedly resampling the saved observations. Blocks keep nearby observations together when estimating uncertainty.",
  "Sharpe": "Average return divided by return variability. The label tells you whether it uses individual trades or annualised daily returns.",
  "DSR": "Deflated Sharpe ratio. It adjusts a Sharpe claim for non-normal returns and the number of alternatives tried.",
  "PBO": "Probability of backtest overfitting. It estimates how often a training winner ranks poorly in held-out training blocks.",
  "Regime": "A price environment classified as bull, bear or sideways. On replay charts the classification uses Bitcoin daily history available at the trade's entry.",
  "Cost model": "Fees and adverse execution are charged on both entry and exit. The older benchmark replay excludes perpetual funding.",
  "Replayed and live paper": "Replay applies recorded rules to archived candles. Live paper observes new closed candles and tracks hypothetical positions prospectively. The populations have separate statistics.",
  "Holdout": "A separate period reserved for a pre-specified confirmation test.",
};

export default function EvidencePage() {
  const demo = appMode() === "demo";
  return (
    <div className="wrap">
      <header className="page-intro">
        <PageTitle primary="Trading" accent="evidence" />
        <nav className="evidence-jump" aria-label="Evidence sections">
          <a className="button mini-btn" href="#validation">Validation status</a>
          <a className="button mini-btn" href={demo ? "#phase6" : "#meaning"}>What this means</a>
          <a className="button mini-btn" href="#market-evidence">Market evidence</a>
          <a className="button mini-btn" href="#benchmarks">Published benchmarks</a>
          {!demo && <a className="button mini-btn" href="#archive">Archive coverage</a>}
          <a className="button mini-btn" href="#read-evidence">Glossary</a>
        </nav>
      </header>
      <Phase6Evidence />
      <section className="evidence-panel" aria-labelledby="setup-evidence">
        <h2 id="setup-evidence"><GradientText followPointer>Earlier Stage C replay</GradientText> · Not validated</h2>
        <p>None of the 12 historical tests passed all five conditions. No forward test started for these setups.
          Gold and silver had less than two years of data and were excluded from decisions.</p>
        <p>Four-hour Wave 3 averaged +9.77 bp across 318 BTC and ETH events. Its 95% interval ranged from −13.67 to +33.61 bp.
          Only 48 of 81 months were positive. The minimum was 57.</p>
        <p>The perpetual replay uses 60 minutes of notice, 12 bp round-trip costs and signed funding through December 30, 2026 UTC.
          The archived benchmarks below use separate assumptions.</p>
        <a className="button mini-btn" href="/trading#setup-history">Replay setups</a>{" "}
        <a className="button mini-btn" href="/replay/scores.csv" download>Download 12 results</a>
      </section>
      <Phase12Evidence />
      <WorkspaceDisclosure />
      <details id="read-evidence" className="evidence-panel">
        <summary>Evidence glossary</summary>
        <dl className="phase12-meaning">{Object.entries(glossary).map(([term, definition]) => (
          <div key={term}><dt>{term}</dt><dd>{definition}</dd></div>
        ))}</dl>
      </details>
    </div>
  );
}
