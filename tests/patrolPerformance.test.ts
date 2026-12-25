/** Michigan State Police MY2019 evaluation, PDF pp. 19, 46 and 62.
 * https://www.ojp.gov/pdffiles1/nij/nlectc/252820.pdf
 */
import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { NEVERA } from '../src/car/catalog/nevera';
import { SUPRA } from '../src/car/catalog/supra';
import { NO_CONTROLS, spawn, stepCar } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { figuresOf, readouts } from '../src/garage/stats';
import { createPursuit, rolling } from '../src/patrol/pursuit';
import { TOWN_GROUND } from '../src/patrol/town/ground';
import { createTownTraffic } from '../src/patrol/town/traffic';
import { speedIn } from '../src/ui/hud';

// These exercise the town; without a page the patrol world would be the highway.
vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

const { spec } = PATROL;
const settings = { spec, assist: 'full', transmission: 'auto' } as const;
const MPH = 0.44704;
const SEED = 40;

describe('2019 Charger Pursuit 5.7 RWD', () => {
  it.each([SUPRA.spec, NEVERA.spec])('can reel in a fleeing $name on a long straight', (target) => {
    // Up the long main road north of the start. SEED carries straight on through its first
    // junctions. Start both at the same corner exit speed, a gap apart.
    // The cruiser never brakes, so once it catches up it rams the suspect: where it is then is what counts.
    const start = { ...rolling(spec, 100, 20), x: 5.4, heading: 0 };
    let cruiser = start;
    const suspect = { ...rolling(target, 200, 20), x: 5.4, heading: 0 };
    const chase = createPursuit(createTownTraffic(1, 'off'), suspect, SEED, target);
    let peak = 0;
    let widest = 0;
    let caughtAt: number | null = null;
    for (let i = 0; i < 46 / STEP; i++) {
      cruiser = stepCar(cruiser, { ...NO_CONTROLS, throttle: 1 }, { ...settings, ground: TOWN_GROUND }, STEP).car;
      chase.step(cruiser, spec, STEP, false);
      peak = Math.max(peak, chase.suspect.vf / MPH);
      widest = Math.max(widest, cruiser.z - chase.suspect.z);
      if (caughtAt === null && Math.hypot(cruiser.x - chase.suspect.x, cruiser.z - chase.suspect.z) < 15) caughtAt = chase.suspect.x;
    }
    expect(peak).toBeGreaterThan(130);
    expect(peak).toBeLessThan(137);
    expect(widest).toBeLessThan(125);
    // Caught still on this road (the verge, at worst), not off down a side street.
    expect(caughtAt).not.toBeNull();
    expect(Math.abs(caughtAt!)).toBeLessThan(20);
  });

  it('matches the dry acceleration runs and the speed shown by the HUD and garage', () => {
    // Keep the whole run on the same level stretch without resetting the drivetrain.
    const start = spawn(20);
    let car = start;
    let steps = 0;
    const timeTo = (speed: number) => {
      while (car.vf < speed && steps * STEP < 120) {
        const next = stepCar(car, { ...NO_CONTROLS, throttle: 1 }, settings, STEP).car;
        car = { ...next, x: start.x, z: start.z };
        steps++;
      }
      return steps * STEP;
    };
    const figures = figuresOf(spec);
    expect(Math.abs(timeTo(60 * MPH) - 6.15)).toBeLessThan(0.12);
    expect(timeTo(100 / 3.6)).toBeCloseTo(figures.zeroTo100, 1);
    expect(Math.abs(timeTo(80 * MPH) - 9.33)).toBeLessThan(0.15);
    expect(Math.abs(timeTo(100 * MPH) - 14.66)).toBeLessThan(0.2);
    expect(Math.abs(timeTo(148.5 * MPH) - 88.59)).toBeLessThan(6);
    timeTo(Infinity);
    expect(speedIn('mph', car.vf)).toBe(149);
    expect(speedIn('kmh', car.vf)).toBe(240);
    expect(readouts(figures, 'mph')).toContainEqual({ label: 'Power', value: '370', unit: 'hp' });
    expect(readouts(figures, 'mph')).toContainEqual({ label: 'Top speed', value: '149', unit: 'mph' });
    expect(readouts(figures, 'kmh')).toContainEqual({ label: 'Top speed', value: '240', unit: 'km/h' });
  });

  it('matches the projected 60 mph stopping distance within two feet', () => {
    const start = rolling(spec, 20, 60 * MPH);
    let car = start;
    let distance = 0;
    for (let i = 0; i < 6 / STEP && car.vf > 0.05; i++) {
      const next = stepCar(car, { ...NO_CONTROLS, brake: 1 }, settings, STEP).car;
      distance += start.z - next.z;
      car = { ...next, x: start.x, z: start.z };
    }
    expect(car.vf).toBeLessThanOrEqual(0.05);
    expect(Math.abs(distance / 0.3048 - 128)).toBeLessThan(2);
  });
});
