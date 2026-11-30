import type { Metadata } from "next";
import { Phase12Evidence } from "@/components/phase12/Phase12Evidence";

export const metadata: Metadata = { title: "Evidence" };

const glossary = {
  "R": "The distance from entry to the initial stop is one unit of risk. A result of −1 R loses that amount before any other specified adjustment.",
  "Gross and net": "Gross R is the result before fees and slippage. Net R is what remains after those costs.",
  "Wilson interval": "A range for a win proportion that accounts for the number of trades. Small samples give less precise ranges.",
  "Bootstrap interval": "A range from repeatedly resampling the saved observations. Blocks keep nearby observations together when estimating uncertainty.",
  "Sharpe": "Average return divided by return variability. The label tells you whether it uses individual trades or annualised daily returns.",
  "DSR": "Deflated Sharpe ratio. It adjusts a Sharpe claim for non-normal returns and the number of alternatives tried.",
  "PBO": "Probability of backtest overfitting. It estimates how often a training winner ranks poorly in held-out training blocks.",
  "Regime": "A price environment classified as bull, bear or sideways. On replay charts the classification uses Bitcoin daily history available at the trade's entry.",
  "Cost model": "Fees and adverse execution are charged on both entry and exit. The application replay excludes perpetual funding.",
  "Replayed and live paper": "Replay applies recorded rules to archived candles. Live paper observes new closed candles and tracks hypothetical positions prospectively. The populations have separate statistics.",
  "Holdout sealed": "The final test period stays sealed until a nominated configuration has explicit approval.",
};

export default function EvidencePage() {
  return (
    <div className="wrap">
      <header className="page-intro">
        <h1 className="page-title">Trading <em>evidence</em></h1>
        <p>Review published results, market-specific replay and paper observations, and the archive coverage behind them.</p>
        <nav className="evidence-jump" aria-label="Evidence sections">
          <a className="button mini-btn" href="#validation">Validation status</a>
          <a className="button mini-btn" href="#meaning">What this means</a>
          <a className="button mini-btn" href="#market-evidence">Market evidence</a>
          <a className="button mini-btn" href="#benchmarks">Published benchmarks</a>
          <a className="button mini-btn" href="#archive">Archive coverage</a>
          <a className="button mini-btn" href="#read-evidence">How to read this page</a>
        </nav>
      </header>
      <Phase12Evidence />
      <section id="read-evidence" className="evidence-panel" aria-labelledby="read-evidence-title">
        <h2 id="read-evidence-title">How to read this page</h2>
        <dl className="phase12-meaning">{Object.entries(glossary).map(([term, definition]) => (
          <div key={term}><dt>{term}</dt><dd>{definition}</dd></div>
        ))}</dl>
      </section>
    </div>
  );
}
