"use client";

import GlareHover from "../react-bits/GlareHover";
import { EdgeStatusLabel } from "@/components/EdgeStatus";
import { IntentLink } from "@/components/IntentLink";
import { MarketQuotes } from "@/components/MarketQuotes";
import { PUBLIC_LIVE, PUBLIC_MODE } from "@/lib/config";
import { timeLabel, type Phase12Index } from "@/lib/phase12";
import { useResource } from "@/lib/use-resource";

const demo = PUBLIC_MODE === "demo";

export function MarketDashboard() {
  const research = useResource<{ index: Phase12Index | null }>(PUBLIC_LIVE ? null : demo ? "/api/phase12?view=evidence" : "/api/phase12", 60_000);
  const index = research.data?.index;
  const watchCount = index?.watches.filter(watch => watch.enabled).length;

  return (
    <>
      <section className="dashboard-section" aria-labelledby="markets-title">
        <header className="section-heading">
          <h2 id="markets-title">Market monitor</h2>
          <IntentLink href="/atlas">All markets</IntentLink>
        </header>
        <MarketQuotes headingLevel={3} />
      </section>
      <section className="dashboard-section" aria-labelledby="research-title">
        <header className="section-heading"><h2 id="research-title">Research and operations</h2></header>
        <div className="project-research-grid">
          <GlareHover className="axis-glare" width="100%" height="100%" glareOpacity={0.12} transitionDuration={800}><article className="project-summary panel">
            <h3>Performance review</h3>
            <EdgeStatusLabel />
            <p>Review archived replay results, execution costs, and the criteria used to judge performance.</p>
            <IntentLink href="/evidence">Review evidence</IntentLink>
          </article></GlareHover>
          <GlareHover className="axis-glare" width="100%" height="100%" glareOpacity={0.12} transitionDuration={800}>
            <article className="project-summary panel">
              <h3>Wave &amp; setup history</h3>
              <p>Replay six setups on four-hour and daily bars. Follow confirmed swings and see results after costs.</p>
              <IntentLink href="/trading#setup-history">Explore replay</IntentLink>
            </article>
          </GlareHover>
          {!PUBLIC_LIVE && <GlareHover className="axis-glare" width="100%" height="100%" glareOpacity={0.12} transitionDuration={800}><article className="project-summary panel">
            <h3>Paper tracking</h3>
            {index ? <>
              <dl className="project-metrics">
                <div><dt>Active watches</dt><dd>{watchCount}</dd></div>
                <div><dt>Open positions</dt><dd>{index.paper.open ?? "Unrecorded"}</dd></div>
              </dl>
              <p>Published {timeLabel(index.updated)}</p>
            </> : research.error ? <p>{demo ? "Paper trade results are unavailable on the public site." : "Paper trade results are temporarily unavailable."}</p> :
              research.data ? <p>Paper tracking results will appear after the first statistics publication.</p> :
              <p role="status">Checking paper tracking…</p>}
            {research.error && !demo && <button type="button" className="button mini-btn" onClick={research.retry}>Retry statistics</button>}
            <IntentLink href="/evidence#forward-paper">View paper watches</IntentLink>
          </article></GlareHover>}
          <GlareHover className="axis-glare" width="100%" height="100%" glareOpacity={0.12} transitionDuration={800}><article className="project-summary panel">
            <h3>Workspace services</h3>
            <p>{PUBLIC_LIVE ? "Check when each market last reported a price." : "Review data freshness, archive coverage, and the services supporting this workspace."}</p>
            <nav aria-label="Project services">
              <IntentLink href="/status">Service status</IntentLink>
              {demo ? null : <IntentLink href="/alerts">Alerts</IntentLink>}
              <IntentLink href="/about">About InsightAxis</IntentLink>
            </nav>
          </article></GlareHover>
        </div>
      </section>
    </>
  );
}
