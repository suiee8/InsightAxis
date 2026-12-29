import { pageMetadata } from "@/lib/site-metadata";
import { MarketGrid } from "./MarketGrid";
import styles from "./grid.module.css";

export const metadata = pageMetadata("Four charts", "Follow Bitcoin and Ethereum spot markets alongside gold and silver perpetual contracts on one-minute Binance charts.");

export default function GridPage() {
  return (
    <div className={styles.view}>
      <header className={styles.heading}>
        <h1>Four charts</h1>
        <span>Binance · 1 min · UTC</span>
      </header>
      <MarketGrid />
    </div>
  );
}
