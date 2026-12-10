import { StarfieldMotion } from "./StarfieldMotion";

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const shades = [.26, .42, .6, .78, .94];

function starPaths(seed: number, count: number, width: number, height: number, scale: number) {
  const rand = random(seed);
  const paths = shades.map(() => "");
  for (let i = 0; i < count; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const glint = i % 27 === 0;
    const size = ((glint ? 1.4 : .5) + rand() ** 2 * .85) * scale;
    const radius = size.toFixed(1);
    const vertical = (size * 2.6).toFixed(1);
    const shade = glint ? 4 : Math.floor(rand() ** 1.7 * shades.length);
    paths[shade] += glint
      ? `M${x} ${y}q${radius} 0 ${radius} -${vertical}q0 ${vertical} ${radius} ${vertical}q-${radius} 0 -${radius} ${vertical}q0 -${vertical} -${radius} -${vertical}z`
      : `M${x} ${y}a${radius} ${radius} 0 1 0 ${(2 * size).toFixed(1)} 0a${radius} ${radius} 0 1 0 -${(2 * size).toFixed(1)} 0z`;
  }
  return paths;
}

const background = [4871, 7109, 2497].map(seed => starPaths(seed, 240, 1200, 900, 1));
const entrance = [1613, 2099, 8677].map(seed => starPaths(seed, 124, 640, 280, 1.25));

function StarLayer({ paths, viewBox, className }: { paths: string[]; viewBox: string; className: string }) {
  return (
    <svg className={className} viewBox={viewBox} preserveAspectRatio="xMidYMid slice" fill="white">
      {paths.map((path, index) => <path key={index} d={path} opacity={shades[index]} />)}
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
    <span className="starfield-entrance" aria-hidden="true">
      {entrance.map((paths, index) => (
        <StarLayer key={index} className="starfield-sparks" viewBox="0 0 640 280" paths={paths} />
      ))}
    </span>
  );
}
