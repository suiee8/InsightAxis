import { pageMetadata } from "@/lib/site-metadata";
import { PageTitle } from "@/components/PageTitle";
import { MarketGrid } from "./MarketGrid";
import styles from "./grid.module.css";

export const metadata = pageMetadata("Four charts", "Follow Bitcoin and Ethereum spot markets alongside gold and silver perpetual contracts on one-minute Binance charts.");

export default function GridPage() {
  return (
    <div className={styles.view}>
      <header className={styles.heading}>
        <PageTitle primary="Four charts" className="grid-title" />
        <span>Binance · 1 min · UTC</span>
      </header>
      <MarketGrid />
    </div>
  );
}
