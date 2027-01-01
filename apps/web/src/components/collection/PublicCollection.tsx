import Link from "next/link";
import { Phase6Evidence } from "../Phase6Evidence";

type Archive = {
  through: string;
  replays: readonly { trial: number; market: string; rule: string; hours: number; priced: number; bp: number | null }[];
  benchmarks: readonly unknown[];
};

export function PublicCollection({ archive }: { archive: Archive }) {
  return <main className="wrap">
    <header className="page-intro"><h1>Research collection</h1>
      <p>Published results through {archive.through}. <Link href="/evidence#benchmarks">Review {archive.benchmarks.length} earlier benchmarks</Link></p>
    </header>
    <Phase6Evidence />
    <details className="evidence-panel">
      <summary>Earlier setup replays · {archive.replays.length} rows</summary>
      <div className="ai-table-wrap">
        <table className="ai-table">
          <thead><tr>{["Market", "Setup", "Bar", "Priced", "Net bp"].map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
          <tbody>{archive.replays.map(r => <tr key={r.trial + r.market}>
            <th scope="row">{r.market}</th><td>{r.rule}</td><td>{r.hours}h</td>
            <td>{r.priced}</td><td>{r.bp?.toFixed(2) ?? "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </main>;
}
