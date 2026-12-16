import { StarfieldMotion } from "./StarfieldMotion";
import { HeadingParticles } from "./HeadingParticles";
import { seededRandom } from "@/lib/motion";

const shades = [.26, .42, .6, .78, .94];

function starPaths(seed: number, count: number, width: number, height: number, scale: number) {
  const rand = seededRandom(seed);
  const paths = [...shades, 1].map(() => "");
  for (let i = 0; i < count; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const glint = i % 27 === 0;
    const size = ((glint ? 1.4 : .5) + rand() ** 2 * .85) * scale;
    const radius = size.toFixed(1);
    const vertical = (size * 2.6).toFixed(1);
    const shade = glint ? shades.length : Math.floor(rand() ** 1.7 * shades.length);
    // Round caps paint a point without two arc commands per star.
    paths[shade] += glint
      ? `M${x} ${y}q${radius} 0 ${radius} -${vertical}q0 ${vertical} ${radius} ${vertical}q-${radius} 0 -${radius} ${vertical}q0 -${vertical} -${radius} -${vertical}z`
      : `M${x} ${y}h0`;
  }
  return paths;
}

const background = [4871, 7109, 2497].map(seed => starPaths(seed, 240, 1200, 900, 1));
const entrance = [1613, 2099, 8677].map(seed => starPaths(seed, 124, 640, 280, 1.25));

function StarLayer({ paths, viewBox, className }: { paths: string[]; viewBox: string; className: string }) {
  return (
    <svg className={className} viewBox={viewBox} preserveAspectRatio="xMidYMid slice" fill="white">
      {paths.map((path, index) => index === shades.length
        ? <path key={index} d={path} />
        : <path key={index} d={path} opacity={shades[index]} stroke="white"
            strokeWidth={1.1 + index * .3} strokeLinecap="round" />)}
    </svg>
  );
}

export function Starfield() {
  return (
    <StarfieldMotion>
      {background.map((paths, index) => (
        <div className="starfield-layer" key={index}>
          <StarLayer className="starfield-surface" viewBox="0 0 1200 900" paths={paths} />
        </div>
      ))}
    </StarfieldMotion>
  );
}

export function StarfieldEntrance() {
  return (
    <HeadingParticles>
      {entrance.map((paths, index) => (
        <StarLayer key={index} className="starfield-sparks" viewBox="0 0 640 280" paths={paths} />
      ))}
    </HeadingParticles>
  );
}
