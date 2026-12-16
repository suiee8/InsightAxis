import { PageTitle } from "@/components/PageTitle";
import Link from "next/link";
import { Icon } from "@/components/icons";

export default function NotFound() {
  return (
    <div className="wrap missing-page">
      <div className="empty" data-build="panel">
        <Icon name="grid" />
        <PageTitle className="page-title not-found-title" primary="Page" accent="not found" />
        <p>404 &middot; This address does not exist in InsightAxis. Check the link or return to your dashboard.</p>
        <Link className="button primary" href="/">
          <Icon name="grid" />
          Go to Dashboard
        </Link>
      </div>
    </div>
  );
}
