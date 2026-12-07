import Link from "next/link";
import { BrandName } from "@/components/BrandName";
import { ACTIVE_MARKETS } from "@/lib/markets";

export default function DashboardPage() {
  return (
    <div className="wrap project-home">
      <header className="project-intro">
        <h1><BrandName /></h1>
        <p>Chart Bitcoin, Ethereum, gold, and silver. Review trade setups, compare backtests, and track paper results in one workspace.</p>
        <Link className="button primary" href="/trading">Open Trading</Link>
      </header>
      <section aria-labelledby="markets-title">
        <h2 id="markets-title">Markets</h2>
        <ul className="project-markets">
          {ACTIVE_MARKETS.map((market) => (
            <li key={market.id}>
              <Link href={`/atlas/${market.id}`}>
                <strong>{market.name}</strong>
                <span>{market.symbol.split(":")[0]?.replace("/", "")} · {market.marketType === "perp" ? "Perpetual" : "Spot"}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <nav className="project-links" aria-label="Research and saved work">
        <Link href="/evidence">View research evidence</Link>
        <Link href="/collection">Open saved work</Link>
      </nav>
      <p className="project-status">Edge status: Unvalidated. Paper tracking only.</p>
    </div>
  );
}
