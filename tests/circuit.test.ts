import { describe, expect, it } from 'vitest';
import { carById } from '../src/car/catalog';
import { stepCar, type CarState } from '../src/car/physics';
import { circuit } from '../src/circuit/layout';
import { circuitGround, placed } from '../src/circuit/ground';
import { racingLine, speedProfile } from '../src/circuit/line';
import { drive, gap } from '../src/circuit/driver';
import { LAPS, lightsOn, order, sinceGo, startRace, stepRace, type Race } from '../src/circuit/race';
import { pointAt, trackCoords } from '../src/circuit/track';
import { gridSlot, stepField, type Entrant, type FieldSetup } from '../src/circuit/field';
import { drivingFor } from '../src/circuit/levels';
import type { Level } from '../src/race/level';

const track = circuit();
const line = racingLine(track);
const ground = circuitGround(track);

describe('the circuit', () => {
  it('is a lap of 4 to 5 km whose parts never come near each other', () => {
    expect(track.length).toBeGreaterThan(4000);
    expect(track.length).toBeLessThan(5000);
    let closest = Infinity;
    for (let i = 0; i < track.count; i += 3) {
      for (let j = 0; j < track.count; j += 3) {
        const apart = Math.min(Math.abs(i - j), track.count - Math.abs(i - j)) * (track.length / track.count);
        if (apart > 150) closest = Math.min(closest, Math.hypot(track.x[i]! - track.x[j]!, track.z[i]! - track.z[j]!));
      }
    }
    expect(closest).toBeGreaterThan(2 * track.wall + 20);
  });

  it('has corners no tighter than a hairpin, and walls clear of the asphalt', () => {
    for (let i = 0; i < track.count; i++) {
      expect(Math.abs(track.curvature[i]!)).toBeLessThan(1 / 18);
      expect(track.wallRight[i]!).toBeGreaterThan(track.halfWidth + 3);
      expect(track.wallLeft[i]!).toBeGreaterThan(track.halfWidth + 3);
    }
  });

  it('maps points back to distance and offset', () => {
    for (const [s, u] of [[10, 0], [1200, 4], [2500, -6], [track.length - 5, 3]] as const) {
      const p = pointAt(track, s, u);
      const back = trackCoords(track, p.x, p.z);
      expect(Math.abs(gap(track, s, back.s))).toBeLessThan(0.3);
      expect(back.u).toBeCloseTo(u, 1);
    }
  });

  it('keeps the racing line on the asphalt', () => {
    for (const o of line.offset) expect(Math.abs(o)).toBeLessThan(track.halfWidth - 1.5);
  });
});

/** Laps one AI car alone on the real physics; returns its lap times and wall hits. */
function lap(id: string, corner: number): { times: number[]; hits: number; offroad: number } {
  const spec = carById(id).spec;
  const speeds = speedProfile(track, line, spec, { corner, brake: corner });
  let car: CarState = placed(track, 30, 0);
  const dt = 1 / 120;
  let prev = 30;
  let hits = 0;
  let offroad = 0;
  let started = -1;
  const times: number[] = [];
  for (let t = 0; t < 300 && times.length < 1; t += dt) {
    const controls = drive(car, spec, { track, line, speeds }, { reaction: 0, wander: 0, wanderRate: 1 },
      { sinceGo: 1, time: t, seed: 0, others: [], cooling: false });
    const step = stepCar(car, controls, { spec, assist: 'full', transmission: 'auto', ground }, dt);
    car = step.car;
    if (step.telemetry.impact > 0) hits++;
    if (step.telemetry.offroad > 0.2) offroad += dt;
    const { s } = trackCoords(track, car.x, car.z);
    if (prev > track.length - 100 && s < 100) {
      if (started >= 0) times.push(t - started);
      started = t;
    }
    prev = s;
  }
  return { times, hits, offroad };
}

describe('the AI driver', () => {
  it.each(['gt3', 'supra', 'rb19'])('laps the %s at the limit without touching a wall or the grass', (id) => {
    const { times, hits, offroad } = lap(id, 1);
    expect(times).toHaveLength(1);
    expect(hits).toBe(0);
    expect(offroad).toBe(0);
  });

  it('laps faster the more of the grip it uses', () => {
    expect(lap('gt3', 1).times[0]!).toBeLessThan(lap('gt3', 0.8).times[0]! - 2);
  });
});

describe('the race', () => {
  const ids = [0, 1];
  const atGrid = () => startRace(ids, () => track.length - 20, () => 0.5);

  it('lights five lights, then goes', () => {
    let race = atGrid();
    const seen = new Set<number>();
    while (race.phase === 'lights') {
      seen.add(lightsOn(race));
      race = stepRace(race, 0.05, new Map(), track.length, 0);
    }
    expect([...seen]).toEqual([1, 2, 3, 4, 5]);
    expect(sinceGo(race)).toBeGreaterThanOrEqual(0);
  });

  it('counts laps from the first crossing and finishes after the last', () => {
    let race: Race = { ...atGrid(), phase: 'racing' };
    const cross = (id: number, laps: number, dt: number) => {
      for (let k = 0; k < laps; k++) {
        race = stepRace(race, dt, new Map([[id, track.length - 10]]), track.length, 0);
        race = stepRace(race, dt, new Map([[id, 10]]), track.length, 0);
        race = stepRace(race, dt, new Map([[id, track.length / 2]]), track.length, 0);
      }
    };
    cross(1, 1, 10);
    cross(0, 1, 10);
    expect(order(race, track.length)).toEqual([0, 1]);
    cross(0, LAPS, 30);
    expect(race.phase).toBe('finished');
    const me = race.runners.find((r) => r.id === 0)!;
    // 10 s to finish the first lap's last step, then two 30 s steps to the line.
    expect(me.bestLap).toBeCloseTo(70);
    expect(me.lastLap).toBeCloseTo(90);
    expect(order(race, track.length)[0]).toBe(0);
  });

  it('does not count a lap for backing over the line and crossing again', () => {
    let race: Race = { ...atGrid(), phase: 'racing' };
    const at = (s: number) => { race = stepRace(race, 1, new Map([[0, s]]), track.length, 0); };
    at(track.length - 10);
    at(10);
    at(track.length - 10);
    at(10);
    expect(race.runners[0]!.lap).toBe(1);
    expect(race.runners[0]!.lastLap).toBeNull();
  });
});

/** A whole race of five drivers at `level` on the real physics: their finishing times and how often they were put back. */
function wholeRace(level: Level, id = 'gt3'): { finished: number[]; recoveries: number; passes: number } {
  const spec = carById(id).spec;
  const setup: FieldSetup = { track, ground, spec, line, assist: 'full', transmission: 'auto' };
  let field: Entrant[] = [0, 1, 2, 3, 4].map((i) => {
    const driving = drivingFor(level, i);
    const slot = gridSlot(track, i);
    return {
      id: i, car: placed(track, slot.s, slot.u), stuck: 0, skill: driving.skill,
      plan: { track, line, speeds: speedProfile(track, line, spec, driving.pace) },
    };
  });
  let race = startRace(field.map((e) => e.id), (i) => gridSlot(track, i).s, () => 0.5);
  const dt = 1 / 60;
  let recoveries = 0;
  let passes = 0;
  let lastOrder = order(race, track.length).join();
  const idle = { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false };
  for (let t = 0; t < 600 && race.runners.some((r) => r.finished === null); t += dt) {
    const cooling = new Set(race.runners.filter((r) => r.finished !== null).map((r) => r.id));
    const step = stepField(setup, field, { dt, sinceGo: sinceGo(race), time: t, controls: idle, cooling });
    recoveries += step.field.filter((e, i) => e.stuck === 0 && field[i]!.stuck > 0 && Math.hypot(e.car.x - field[i]!.car.x, e.car.z - field[i]!.car.z) > 0.5).length;
    field = [...step.field];
    race = stepRace(race, dt, new Map(field.map((e) => [e.id, trackCoords(track, e.car.x, e.car.z).s])), track.length, -1);
    const now = order(race, track.length).join();
    if (now !== lastOrder && race.phase !== 'lights') passes++;
    lastOrder = now;
  }
  return { finished: race.runners.map((r) => r.finished ?? Infinity), recoveries, passes };
}

describe('a whole race', () => {
  const results = Object.fromEntries((['easy', 'insane'] as const).map((l) => [l, wholeRace(l)]));

  it.each(['easy', 'insane'] as const)('%s: everyone finishes the %s laps without needing to be rescued often', (level) => {
    const { finished, recoveries } = results[level]!;
    expect(finished.every(Number.isFinite)).toBe(true);
    expect(recoveries).toBeLessThanOrEqual(1);
  });

  it('finishes sooner at a harder level', () => {
    expect(Math.min(...results.insane!.finished)).toBeLessThan(Math.min(...results.easy!.finished) - 5);
  });
});
