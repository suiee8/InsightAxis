"use client";

import { DESIGN_TOKENS } from "@/lib/design-tokens";
import { IntentLink } from "@/components/IntentLink";
import DotGrid from "./DotGrid";
import GradientText from "./GradientText";
import Magnet from "./Magnet";
import ShinyText from "./ShinyText";
import StarBorder from "./StarBorder";

const { brand, semantic } = DESIGN_TOKENS.colors;
const silverMint = [brand.white, brand.accent, brand.white, semantic.up];

export function MarketHeading() {
  return <>
    <div aria-hidden="true" className="axis-field">
      <DotGrid dotSize={2.4} gap={13} baseColor={brand.subtle} activeColor={semantic.up}
        opacity={0.68} proximity={95} shockRadius={155} swell={1.2} dpr={1.5} />
    </div>
    <div className="axis-intro">
      <p className="project-eyebrow"><ShinyText speed={1.7} delay={5} followPointer>Binance · Market research</ShinyText></p>
      <h1 className="dashboard-title">
        <GradientText colors={silverMint} animationSpeed={10} followPointer pauseOnHover>Dashboard</GradientText>
      </h1>
    </div>
  </>;
}

export function TradingLink() {
  return <Magnet wrapperClassName="axis-magnet" padding={24} maxOffset={4} magnetStrength={5}>
    <StarBorder as={IntentLink} href="/trading" className="axis-trade" radius={10}
      duration={5} color={brand.white} trailColor={semantic.up} thickness={1.5}
      backgroundColor={brand.surfaceRaised} textColor={brand.white} hover="brighten">
      Open trading <span aria-hidden="true">↗</span>
    </StarBorder>
  </Magnet>;
}
