import { expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', async (real) => ({ ...(await real<object>()), patrolRoad: true, patrolWorld: 'town' }));

import { createAirUnit } from '../src/patrol/airUnit';
import { createPursuit, ESCAPE_GAP, LOSE } from '../src/patrol/pursuit';
import { SUPRA } from '../src/car/catalog/supra';
import { carAt, openings, onRoad } from '../src/patrol/town/spots';
import { PROFILES } from '../src/patrol/town/layout';
import { createTownTraffic } from '../src/patrol/town/traffic';

const { road, s, dir } = openings()[0]!;
const suspect = carAt(SUPRA.spec, onRoad(road, s, dir, PROFILES[road.cls].lanes[0]!), 40);

it('is sent a few seconds in, finds the suspect, and stays until it is no longer wanted', () => {
  const air = createAirUnit();
  expect(air.update(true, 1, suspect, 0, 1 / 60)).toBeNull();
  const news: string[] = [];
  let car = suspect;
  for (let t = 5; t < 65; t += 1 / 30) {
    car = { ...car, x: car.x + Math.sin(car.heading) * 50 / 30, z: car.z - Math.cos(car.heading) * 50 / 30 };
    const said = air.update(true, t, car, 0, 1 / 30);
    if (said) news.push(said);
  }
  expect(news).toEqual(['sent', 'sees']);
  expect(air.sees).toBe(true);
  for (let t = 0; t < 90; t += 1 / 30) air.update(false, 70, { ...car, vf: 0 }, 0, 1 / 30);
  expect(air.sound).toBeNull();
});

it('makes a suspect it can see take longer to lose', () => {
  const seconds = (watched: boolean): number => {
    const traffic = createTownTraffic(1);
    traffic.level = 'off';
    const pursuit = createPursuit(traffic, suspect, 1);
    pursuit.watched = watched;
    for (let i = 0; i < 60 * 120; i++) {
      pursuit.step({ ...pursuit.suspect, x: pursuit.suspect.x + ESCAPE_GAP + 200, vf: 0 }, SUPRA.spec, 1 / 60, false);
      if (i === 0) expect(pursuit.slipping).toBeCloseTo(watched ? LOSE * 3 : LOSE, 0);
      if (pursuit.outcome) return i / 60;
    }
    return Infinity;
  };
  expect(seconds(false)).toBeCloseTo(LOSE, 0);
  expect(seconds(true)).toBeGreaterThan(LOSE * 2);
  expect(seconds(true)).toBeLessThan(LOSE * 4);
});
