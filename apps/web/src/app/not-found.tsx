import Link from "next/link";
import { Icon } from "@/components/icons";

export default function NotFound() {
  return (
    <div className="wrap" style={{ padding: "60px 0" }}>
      <div className="empty" data-build="panel">
        <Icon name="atlas" />
        <h1 style={{ fontSize: "1.5rem", fontWeight: 400, letterSpacing: "-0.04em", margin: 0 }}>Page not found</h1>
        <p>That address does not exist in InsightAxis.</p>
        <Link className="button primary" href="/">
          <Icon name="grid" />
          Go to Dashboard
        </Link>
      </div>
    </div>
  );
}
