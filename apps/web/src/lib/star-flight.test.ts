import { expect, test } from "vitest";
import { seededRandom } from "./motion";
import { sampleFlight, starFlight } from "./star-flight";

const target = { x: 112, y: 84 };

test.each([true, false])("stars start and finish softly at the expected positions (compact %s)", compact => {
  const next = seededRandom(2000);
  for (let i = 0; i < 24; i++) {
    const star = starFlight(target, i / 23, i, compact, next);
    const end = star.delay + star.duration;
    expect(end).toBeLessThan(1200);
    expect(sampleFlight(star, 0)).toBeNull();
    const start = sampleFlight(star, star.delay + 1)!;
    const finish = sampleFlight(star, end - 1)!;
    expect(start.x).toBeCloseTo(target.x + star.dx, 2);
    expect(start.y).toBeCloseTo(target.y + star.dy, 2);
    expect(start.alpha).toBeLessThan(.001);
    expect(finish.x).toBeCloseTo(target.x, 3);
    expect(finish.y).toBeCloseTo(target.y, 3);
    expect(finish.alpha).toBeLessThan(.001);
    expect(sampleFlight(star, end + 1)).toBeNull();
  }
});

test("phone paths travel less while retaining the same sweep and easing", () => {
  const flight = (across: number, mobile: boolean) => starFlight(target, across, 0, mobile, seededRandom(91));
  const phone = flight(0, true);
  const desktop = flight(0, false);
  expect(Math.hypot(phone.dx, phone.dy)).toBeLessThan(Math.hypot(desktop.dx, desktop.dy));
  expect(flight(1, true).delay).toBeGreaterThan(phone.delay);
  expect(phone.duration).toBe(desktop.duration);
  const middle = sampleFlight(phone, phone.delay + phone.duration / 2)!;
  expect(middle.alpha).toBe(phone.opacity);
  expect(middle.radius).toBeGreaterThan(0);
  expect(middle.x).not.toBeCloseTo(target.x + phone.dx / 2);
});
