type Point = { x: number; y: number };

/** The letters stay still. Each star follows a curved path to a point on the ink. */
export function starFlight(target: Point, across: number, index: number, compact: boolean, next: () => number) {
  const angle = next() * Math.PI * 2;
  const depth = next();
  const radius = (compact ? 48 : 78) + depth * (compact ? 135 : 226);
  const dx = radius * (Math.cos(angle) + .26);
  const dy = radius * (.52 * Math.sin(angle) + .25);
  const curl = .12 + next() * .19;
  const flare = index % 13 === 0;
  return {
    ...target, dx, dy, bendX: -dy * curl, bendY: dx * curl * .75,
    delay: Math.max(0, Math.min(1, across)) * 146 + next() * 84,
    duration: 690 + depth * 132 + next() * 138,
    size: (flare ? 1.28 : .52) + depth * .78,
    opacity: .38 + next() * .57,
    flare, trail: depth > .6 && index % 3 === 0,
  };
}

type Flight = ReturnType<typeof starFlight>;

/** A time-based ease with zero velocity at both ends, independent of frame rate. */
export function sampleFlight(star: Flight, elapsed: number) {
  const t = (elapsed - star.delay) / star.duration;
  if (t <= 0 || t >= 1) return null;
  const r = (1 - t) ** 3 * (1 + 3 * t);
  const arc = 4 * r * (1 - r);
  const fade = Math.min(1, t / .19, (1 - t) / .36);
  const glint = star.flare ? Math.sin(Math.PI * t) ** 6 : 0;
  return {
    x: star.x + star.dx * r + star.bendX * arc,
    y: star.y + star.dy * r + star.bendY * arc,
    radius: star.size * (.55 + .72 * r + .52 * glint),
    alpha: star.opacity * fade * fade * (3 - 2 * fade),
    // Tangent of the path over the preceding few milliseconds, not the last frame.
    tail: star.trail ? 12 * t * (1 - t) ** 2 * 14 / star.duration : 0,
    slope: 4 * (1 - 2 * r),
  };
}
