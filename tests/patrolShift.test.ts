import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { PATROL } from '../src/car/catalog/patrol';
import { NO_CONTROLS, speedOf, stepCar, type CarState } from '../src/car/physics';
import { randomStream } from '../src/core/noise';
import { STEP } from '../src/game/simulation';
import { OFFENDERS, roster, whereabouts } from '../src/patrol/calls';
import { COOLDOWN, FIRST } from '../src/patrol/gear';
import { BOLT, createPursuit, ESCAPE_GAP, HEAD_START, HOLD, LOSE, PATIENCE } from '../src/patrol/pursuit';
import { rankAt, seasoned } from '../src/patrol/career';
import { createShiftRun } from '../src/patrol/shiftRun';
import { condition, grade, NO_TALLY, POINTS, settle, strength } from '../src/patrol/shift';
import { clearanceAt, nearestRoad, TOWN_GROUND } from '../src/patrol/town/ground';
import { PROFILES, town } from '../src/patrol/town/layout';
import { routeTo } from '../src/patrol/town/route';
import { callSpot, carAt, onRoad, openings } from '../src/patrol/town/spots';
import { createTownTraffic } from '../src/patrol/town/traffic';

const quiet = () => {
  const traffic = createTownTraffic(1);
  traffic.level = 'off';
  return traffic;
};
const parkedBehind = (car: CarState, metres: number): CarState => carAt(PATROL.spec, {
  x: car.x - Math.sin(car.heading) * metres, z: car.z + Math.cos(car.heading) * metres, heading: car.heading,
});

describe('shift rules', () => {
  it('sends five different people, an easy one first and a hypercar last', () => {
    for (let seed = 1; seed < 20; seed++) {
      const calls = roster(seed);
      expect(new Set(calls.map((c) => c.id)).size).toBe(5);
      expect(calls.map((c) => c.turn)).toEqual(['first', 'middle', 'middle', 'middle', 'last']);
    }
    expect(new Set(Array.from({ length: 20 }, (_, i) => roster(i).map((c) => c.id).join())).size).toBeGreaterThan(8);
    expect(new Set(Array.from({ length: 40 }, (_, i) => roster(i).map((c) => c.id)).flat()).size).toBe(OFFENDERS.length);
  });

  it('draws each suspect about as often as any other in the same place', () => {
    const random = randomStream(11);
    const shifts = Array.from({ length: 2000 }, () => roster(Math.floor(random() * 0x100000000)));
    for (const { id, turn } of OFFENDERS) {
      const rivals = OFFENDERS.filter((o) => o.turn === turn).length;
      const share = shifts.filter((calls) => calls.some((c) => c.id === id)).length / shifts.length;
      expect(Math.abs(share - (turn === 'middle' ? 3 : 1) / rivals)).toBeLessThan(0.05);
    }
  });

  it('pays for a quick, clean arrest and takes points off for damage', () => {
    const clean = settle('Van', 500, 'caught', { ...NO_TALLY, seconds: 0, pits: 1 });
    expect(clean.points).toBe(500 + POINTS.quick + POINTS.pit + POINTS.clean);
    const messy = settle('Van', 500, 'caught', { ...NO_TALLY, seconds: 0, pits: 1, crashes: 3, property: 2 });
    expect(messy.points).toBe(clean.points - POINTS.clean + 3 * POINTS.crash + 2 * POINTS.property);
  });

  it('pays more for each arrest in a row, and starts again when one gets away', () => {
    const run = createShiftRun(3);
    const end = { seconds: 200, pits: 0, surrendered: false, gear: false };
    const row = (['caught', 'caught', 'escaped', 'caught', 'caught'] as const).map((outcome) => {
      const { lines } = run.close(outcome, end);
      run.due(100, true);
      return lines.find((l) => l.label.endsWith('in a row'))?.points ?? 0;
    });
    expect(row).toEqual([0, POINTS.streak, 0, 0, POINTS.streak]);
  });

  it('charges for a written-off cruiser', () => {
    const own = settle('Van', 500, 'caught', { ...NO_TALLY, seconds: 0 });
    expect(settle('Van', 500, 'caught', { ...NO_TALLY, seconds: 0, cruisers: 1 }).points).toBe(own.points + POINTS.cruiser);
  });

  it('never pays for a suspect who got away, nor less than nothing', () => {
    expect(settle('Van', 500, 'escaped', { ...NO_TALLY, pits: 2, surrendered: true }).points).toBe(0);
    expect(settle('Van', 500, 'escaped', { ...NO_TALLY, crashes: 9 }).points).toBe(0);
  });

  it('grades a perfect shift A+ and an empty one F', () => {
    const best = POINTS.quick * 0.8 + POINTS.pit + POINTS.surrender + POINTS.gear + POINTS.clean;
    expect(grade(3200 + 5 * best, 3200, 5)).toBe('A+');
    // Every suspect stopped, but slowly and with no style.
    expect(grade(3200, 3200, 5)).toBe('D');
    expect(grade(3200 * 0.6, 3200, 5)).toBe('D');
    expect(grade(0, 3200, 5)).toBe('F');
  });

  it('promotes on points and sends harder suspects to higher ranks', () => {
    expect(rankAt(0)).toEqual({ name: 'Cadet', level: 0, next: { name: 'Officer', points: 4000 } });
    expect(rankAt(4000).name).toBe('Officer');
    expect(rankAt(1e9)).toMatchObject({ name: 'Captain', next: null });
    const [easy] = roster(1);
    expect(seasoned(easy!, 0)).toEqual({ ...easy!, tough: 1 });
    expect(seasoned(easy!, 5).cruise).toBeGreaterThan(easy!.cruise);
    expect(seasoned(easy!, 5).tough).toBeGreaterThan(1.3);
  });

  it('weakens the engine only once the cruiser is half wrecked', () => {
    expect(condition({ front: 0, rear: 0, left: 0, right: 0 })).toBe(1);
    expect(strength(0.5)).toBe(1);
    expect(strength(condition({ front: 1, rear: 1, left: 1, right: 1 }))).toBeCloseTo(0.6);
  });
});

describe('where calls come in', () => {
  it('puts a suspect at the kerb a short drive away, clear of anything solid', () => {
    const random = randomStream(3);
    for (const { from } of OFFENDERS) {
      for (const here of [{ x: 0, z: -144 }, { x: 1500, z: 1200 }, { x: -1800, z: 900 }]) {
        const spot = callSpot(from, here, random);
        const away = Math.hypot(spot.x - here.x, spot.z - here.z);
        expect(away).toBeGreaterThan(200);
        expect(clearanceAt(spot.x, spot.z)).toBeGreaterThan(1.2);
        expect(nearestRoad(spot.x, spot.z)!.distance).toBeLessThan(PROFILES.highway.pullOver);
        expect(whereabouts(spot)).toContain(spot.street);
      }
    }
  });

  it('has plenty of straight streets to open a chase on', () => {
    expect(openings().length).toBeGreaterThan(8);
  });

  it('finds a way by road and names the first turn', () => {
    const a = openings()[0]!, b = openings().at(-1)!;
    const from = onRoad(a.road, a.s, a.dir, 2), to = onRoad(b.road, b.s, b.dir, 2);
    const route = routeTo(from, to)!;
    expect(route.length).toBeGreaterThan(Math.hypot(from.x - to.x, from.z - to.z) * 0.95);
    expect(Math.hypot(route.points[0]! - from.x, route.points[1]! - from.z)).toBeLessThan(6);
    expect(Math.hypot(route.points.at(-2)! - to.x, route.points.at(-1)! - to.z)).toBeLessThan(6);
    for (let i = 2; i < route.points.length; i += 2) {
      expect(Math.hypot(route.points[i]! - route.points[i - 2]!, route.points[i + 1]! - route.points[i - 1]!)).toBeLessThan(45);
    }
    expect(route.turn && town().roads.some((r) => r.name === route.turn!.street)).toBe(true);
  });
});

describe('routes on divided roads', () => {
  it('never sends a car back through the barrier it is driving beside', () => {
    const road = town().roads.find((r) => r.cls === 'highway' && r.path.length > 500)!;
    const here = onRoad(road, 300, 1, 5), behind = onRoad(road, 60, -1, 5);
    const route = routeTo(here, behind)!;
    // On to the next junction and round, not 240 m backwards.
    expect(route.length).toBeGreaterThan(400);
    const first = [route.points[4]! - here.x, route.points[5]! - here.z] as const;
    expect(first[0] * Math.sin(here.heading) - first[1] * Math.cos(here.heading)).toBeGreaterThan(0);
  });

  it('sends calls a short drive away, even from a divided road', () => {
    const random = randomStream(5);
    const beltway = town().roads.filter((road) => road.cls === 'highway' && road.path.length > 80);
    const drives = Array.from({ length: 200 }, (_, i) => {
      const road = beltway[i % beltway.length]!;
      const here = onRoad(road, random() * road.path.length, i % 3 ? 1 : -1, 6);
      return routeTo(here, callSpot(OFFENDERS[i % OFFENDERS.length]!.from, here, random))!.length;
    }).sort((x, y) => x - y);
    expect(drives[100]).toBeLessThan(1200);
    expect(drives.filter((metres) => metres > 2500).length).toBeLessThan(10);
  });

  it('keeps calls off the divided roads, where a missed suspect is out of reach', () => {
    const random = randomStream(8);
    for (let i = 0; i < 60; i++) {
      const spot = callSpot(OFFENDERS[i % OFFENDERS.length]!.from, { x: (i % 8) * 500 - 1800, z: (i % 7) * 550 - 1700 }, random);
      expect(town().roads[nearestRoad(spot.x, spot.z)!.road]!.cls).not.toBe('highway');
    }
  });
});

describe('a call in progress', () => {
  const hatch = OFFENDERS[0]!;
  const opening = openings()[0]!;
  const start = (speed: number) => carAt(hatch.spec, onRoad(opening.road, opening.s + opening.dir * 90, opening.dir, 2), speed);

  it('waits at the kerb until the cruiser is close, then runs', () => {
    const pursuit = createPursuit(quiet(), start(0), 1, hatch.spec, hatch.cruise, { waiting: true });
    const far = parkedBehind(pursuit.suspect, BOLT + 50);
    for (let t = 0; t < 5; t += STEP) pursuit.step(far, PATROL.spec, STEP, false);
    expect(pursuit.waiting).toBe(true);
    expect(pursuit.elapsed).toBe(0);
    const near = parkedBehind(pursuit.suspect, BOLT - 20);
    for (let t = 0; t < 4; t += STEP) pursuit.step(near, PATROL.spec, STEP, false);
    expect(pursuit.waiting).toBe(false);
    expect(speedOf(pursuit.suspect)).toBeGreaterThan(8);
  });

  it('sets off anyway if nobody comes', () => {
    const pursuit = createPursuit(quiet(), start(0), 1, hatch.spec, hatch.cruise, { waiting: true });
    const far = parkedBehind(pursuit.suspect, 500);
    for (let t = 0; t < PATIENCE + 1; t += 0.05) pursuit.step(far, PATROL.spec, 0.05, false);
    expect(pursuit.waiting).toBe(false);
  });

  it('leaves time to catch up with a suspect who set off before anyone came', () => {
    const pursuit = createPursuit(quiet(), start(0), 1, hatch.spec, hatch.cruise, { waiting: true });
    const away = () => parkedBehind(pursuit.suspect, ESCAPE_GAP + 100);
    for (let t = 0; t < PATIENCE + 0.1; t += 0.05) pursuit.step(away(), PATROL.spec, 0.05, false);
    let t = 0;
    for (; t < 90 && !pursuit.outcome; t += 1 / 60) pursuit.step(away(), PATROL.spec, 1 / 60, false);
    expect(pursuit.outcome).toBe('escaped');
    expect(t).toBeGreaterThan(HEAD_START + LOSE - 1);
  });

  it('is caught after a standoff even with a gap left to back into', () => {
    // Its engine has died, though the car is barely marked.
    const dead = { ...hatch.spec, torque: hatch.spec.torque.map(([rpm]) => [rpm, 0] as const) };
    const pursuit = createPursuit(quiet(), start(0), 1, dead, hatch.cruise);
    let t = 0;
    for (; t < 12 && !pursuit.outcome; t += STEP) pursuit.step(parkedBehind(pursuit.suspect, 6), PATROL.spec, STEP, false);
    expect(pursuit.surrendered).toBe(false);
    expect(pursuit.outcome).toBe('caught');
    expect(t).toBeGreaterThan(HOLD + 2);
  });

  it('gives up once stopped with the cruiser beside it, if it is the sort to', () => {
    for (const yields of [true, false]) {
      const pursuit = createPursuit(quiet(), start(0), 1, hatch.spec, 0.01, { yields });
      const cop = parkedBehind(pursuit.suspect, 6);
      for (let t = 0; t < HOLD + 1.5; t += STEP) pursuit.step(cop, PATROL.spec, STEP, false);
      expect(pursuit.surrendered).toBe(yields);
      expect(pursuit.outcome).toBe(yields ? 'caught' : null);
    }
  });

  it('counts a spin the cruiser causes as one PIT', () => {
    const pursuit = createPursuit(quiet(), start(22), 1, hatch.spec, hatch.cruise);
    const s = pursuit.suspect;
    // Alongside its rear quarter, faster and turning in.
    const side = 2.1, back = 3.2;
    let cop: CarState = { ...carAt(PATROL.spec, {
      x: s.x - Math.cos(s.heading) * side - Math.sin(s.heading) * back,
      z: s.z - Math.sin(s.heading) * side + Math.cos(s.heading) * back, heading: s.heading + 0.25,
    }, 27) };
    for (let t = 0; t < 2.5; t += STEP) {
      cop = stepCar(cop, { ...NO_CONTROLS, throttle: 1, steer: t < 0.5 ? 0.6 : 0 },
        { spec: PATROL.spec, assist: 'full', transmission: 'auto', ground: TOWN_GROUND }, STEP).car;
      const hit = pursuit.step(cop, PATROL.spec, STEP, false);
      if (hit) cop = hit.car;
    }
    expect(pursuit.pits).toBe(1);
    expect(pursuit.wreckage).toBeGreaterThan(0);
  });
});

describe('spikes and roadblocks', () => {
  const van = OFFENDERS.find((o) => o.id === 'van')!;
  /** A van with a clear run, and the cruiser 70 m behind it all the way. */
  const run = (kind: 'spikes' | 'roadblock' | null, seconds = 30, seed = 5) => {
    const opening = openings()[1]!;
    const pursuit = createPursuit(quiet(), carAt(van.spec, onRoad(opening.road, opening.s, opening.dir, 2), 22), seed, van.spec, van.cruise, van);
    let called = false, sum = 0, after = 0;
    for (let t = 0; t < seconds; t += STEP) {
      const cop = { ...parkedBehind(pursuit.suspect, 70), vf: speedOf(pursuit.suspect) };
      if (!called && kind && t > FIRST) called = pursuit.call(kind);
      pursuit.step(cop, PATROL.spec, STEP, false);
      if (t > FIRST + 7) { sum += speedOf(pursuit.suspect); after++; }
    }
    return { pursuit, called, mean: sum / after };
  };

  it('is not ready at once, and takes a while to come back', () => {
    const { pursuit, called } = run('spikes', FIRST + 2);
    expect(called).toBe(true);
    expect(pursuit.gear.wait.spikes).toBeGreaterThan(COOLDOWN.spikes - 3);
    expect(pursuit.call('spikes')).toBe(false);
  });

  it('slows a van whose tyres it tears', () => {
    const spiked = run('spikes', 26);
    expect(spiked.pursuit.gear.helped).toBe(true);
    expect(spiked.mean).toBeLessThan(run(null, 26).mean * 0.85);
  });

  it('wears a car out that keeps running on torn tyres', () => {
    const { pursuit } = run('spikes', 36);
    expect(pursuit.wreckage).toBeGreaterThan(run(null, 36).pursuit.wreckage + 0.1);
  });

  it('parks two cruisers across the road ahead that a car cannot drive through', () => {
    const { pursuit, called } = run('roadblock', FIRST + 1);
    expect(called).toBe(true);
    const [unit] = pursuit.gear.block;
    expect(pursuit.gear.block).toHaveLength(2);
    expect(Math.hypot(unit!.x - pursuit.suspect.x, unit!.z - pursuit.suspect.z)).toBeGreaterThan(80);
    expect(pursuit.gear.touch({ ...unit!, vf: 5 }, PATROL.spec)).not.toBeNull();
  });
});
