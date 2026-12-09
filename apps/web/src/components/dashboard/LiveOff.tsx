import Link from "next/link";

export function LiveOff({ label }: { label: string }) {
  return <p className="ai-sub" role="status">{label} is disabled for this exchange. <Link href="/status">Check the market feed status</Link>.</p>;
}

