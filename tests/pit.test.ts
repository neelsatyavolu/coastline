import { afterEach, describe, expect, it } from 'vitest';
import { CARS } from '../src/car/catalog';
import { GT3 } from '../src/car/catalog/gt3';
import type { CarSpec } from '../src/car/catalog/types';
import { spawn, stepCar, type CarState } from '../src/car/physics';
import { ASSIST_TIME, assistControls, offerPit, pitContact, pitOutcome, setAssisted, type PitTarget } from '../src/car/pit';
import { overlap, playerBox } from '../src/traffic/sim/collision';
import { bendNear } from '../src/world/bends';
import { lateralX, roadHeading } from '../src/world/road';
import { createEventBus } from '../src/game/events';
import { cancels } from '../src/pit/feature';
import { pitTargets } from '../src/pit/targets';
import { pit as policePit } from '../src/police/contact';
import { createUnit } from '../src/police/driver';
import { createSquad } from '../src/police/units';
import { PIT_MASS, pit as trafficPit } from '../src/traffic/sim/collision';
import { CLOSED_HOLD, CLOSED_REACH, createTraffic } from '../src/traffic/sim/traffic';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import type { Vehicle } from '../src/traffic/sim/state';
import { VEHICLES } from '../src/traffic/specs';

const DT = 1 / 120;
const SETTINGS = { assist: 'full', transmission: 'auto' } as const;

function clearStretch(length: number, from = 3000): number {
  for (let s = from; s < from + 60000; s += 100) {
    let clear = true;
    for (let x = 0; x <= length && clear; x += 50) clear = !bendNear(s + x, 300);
    if (clear) return s;
  }
  throw new Error('no clear stretch');
}

const S = clearStretch(700) + 100;
const H = roadHeading(S);
const forward = { x: Math.sin(H), z: -Math.cos(H) };
const right = { x: Math.cos(H), z: Math.sin(H) };

/** A target at S in the road's middle lane, driving at `speed`. */
const target = (speed = 25): PitTarget => ({
  id: 7, x: lateralX(S, 1.9), z: -S, heading: H, halfLength: 2.6, halfWidth: 1,
  vx: forward.x * speed, vz: forward.z * speed,
});

/** The player `back` metres behind the target and `side` metres to its right, at `speed`. */
const behind = (back: number, side: number, speed = 27): CarState => {
  const t = target();
  return { ...spawn(S), x: t.x - forward.x * back + right.x * side, z: t.z - forward.z * back + right.z * side, heading: H, vf: speed };
};

/** The target `dt` later, holding its lane as traffic does. */
const moved = (t: PitTarget, dt: number): PitTarget => {
  const s = -t.z + 25 * dt;
  const heading = roadHeading(s);
  return { ...t, x: lateralX(s, 1.9), z: -s, heading, vx: Math.sin(heading) * 25, vz: -Math.cos(heading) * 25 };
};

describe('offerPit', () => {
  it('offers the side the player is on', () => {
    expect(offerPit(GT3.spec, behind(7, 2.2), [target()])).toMatchObject({ id: 7, side: 1 });
    expect(offerPit(GT3.spec, behind(7, -2.2), [target()])).toMatchObject({ id: 7, side: -1 });
  });

  it('offers nothing too slow, too far, dead astern, ahead of the target or going the other way', () => {
    expect(offerPit(GT3.spec, behind(7, 2.2, 9), [target()])).toBeNull();
    expect(offerPit(GT3.spec, behind(7, 2.2), [target(8)])).toBeNull();
    expect(offerPit(GT3.spec, behind(20, 2.2), [target()])).toBeNull();
    expect(offerPit(GT3.spec, behind(7, 0.2), [target()])).toBeNull();
    expect(offerPit(GT3.spec, behind(-5, 2.2), [target()])).toBeNull();
    expect(offerPit(GT3.spec, behind(7, 6), [target()])).toBeNull();
    const oncoming = { ...target(), heading: H + Math.PI, vx: -forward.x * 25, vz: -forward.z * 25 };
    expect(offerPit(GT3.spec, behind(7, 2.2), [oncoming])).toBeNull();
  });
});

/** The player's nose beside the target's rear right quarter, moving `sideways` m/s into it. */
const touching = (sideways: number, speed = 27): CarState => ({ ...behind(3.9, 1.85, speed), vr: -sideways });

const contactOf = (spec: CarSpec, car: CarState, t: PitTarget) => {
  const hit = overlap(playerBox(spec, car), t);
  return hit ? pitContact(spec, car, t, hit) : null;
};

describe('pitContact', () => {
  it('counts a front corner on a rear quarter with some sideways closing', () => {
    expect(contactOf(GT3.spec, touching(2), target())).toBe(1);
    const left = { ...behind(3.9, -1.85), vr: 2 };
    expect(contactOf(GT3.spec, left, target())).toBe(-1);
  });

  it('does not count a lean, a rear-end hit, a slow touch or a hit alongside', () => {
    expect(contactOf(GT3.spec, touching(0.1), target())).toBeNull();
    expect(contactOf(GT3.spec, behind(4.7, 0, 30), target())).toBeNull();
    expect(contactOf(GT3.spec, touching(2, 9), target(8))).toBeNull();
    expect(contactOf(GT3.spec, { ...behind(0, 1.85), vr: -2 }, target())).toBeNull();
  });

  it('does not count a car that cuts across into a player driving straight', () => {
    const t = target();
    const cutting = { ...t, vx: t.vx + right.x * 2, vz: t.vz + right.z * 2 };
    expect(contactOf(GT3.spec, touching(0), cutting)).toBeNull();
  });

  it('leaves the player driving on and clear of the target', () => {
    const car = touching(2.5);
    const t = target();
    const hit = overlap(playerBox(GT3.spec, car), t)!;
    const after = pitOutcome(car, t, 1, hit);
    expect(after.vf).toBeGreaterThan(car.vf * 0.93);
    expect(Math.abs(after.vr)).toBeLessThan(0.3);
    expect(Math.abs(after.yawRate)).toBeLessThan(0.1);
    expect(overlap(playerBox(GT3.spec, after), t)).toBeNull();
  });
});

describe('with the assist on', () => {
  afterEach(() => setAssisted(null));

  it('counts a straight touch on the back half of that car only', () => {
    const car = { ...behind(4.6, 0.9, 27) };
    expect(contactOf(GT3.spec, car, target())).toBeNull();
    setAssisted({ id: 7, side: 1 });
    expect(contactOf(GT3.spec, car, target())).toBe(1);
    expect(contactOf(GT3.spec, car, { ...target(), id: 8 })).toBeNull();
    expect(contactOf(GT3.spec, behind(0, 1.85), target())).toBeNull();
  });

  it('takes the offered side when the car has swerved straight in front', () => {
    setAssisted({ id: 7, side: -1 });
    expect(contactOf(GT3.spec, behind(4.6, 0.1, 27), target())).toBe(-1);
  });

  it('still needs both cars at speed and going the same way', () => {
    setAssisted({ id: 7, side: 1 });
    expect(contactOf(GT3.spec, behind(4.6, 0.9, 9), target(8))).toBeNull();
    const oncoming = { ...target(), heading: H + Math.PI, vx: -forward.x * 25, vz: -forward.z * 25 };
    expect(contactOf(GT3.spec, behind(4.6, 0.9, 27), oncoming)).toBeNull();
  });
});

describe('assist', () => {
  /** Drives the real physics with the assist until the PIT lands; seconds taken, or Infinity. */
  const run = (spec: CarSpec, back: number, side: number, speed: number): number => {
    let car = behind(back, side, speed);
    let t = target();
    const offer = offerPit(spec, car, [t]);
    if (!offer) return Infinity;
    for (let i = 0; i * DT <= ASSIST_TIME; i++) {
      car = stepCar(car, assistControls(spec, car, t, offer.side), { ...SETTINGS, spec }, DT).car;
      t = moved(t, DT);
      const hit = overlap(playerBox(spec, car), t);
      if (hit) return pitContact(spec, car, t, hit) === offer.side ? i * DT : Infinity;
    }
    return Infinity;
  };

  it.each(CARS.map((c) => [c.spec.name, c.spec] as const))('lands the PIT in the %s from either side', (_name, spec) => {
    for (const side of [2.4, -2.4]) {
      expect(run(spec, 6, side, 27)).toBeLessThanOrEqual(ASSIST_TIME);
    }
  });

  it('lands it from further back, wider out and closing faster', () => {
    // [metres between the middles, metres to the side, the player's speed against a target at 25]
    const cases = [
      [8, 3, 28], [5, 2.1, 25.5], [7, -3.2, 30], [9, 2.4, 27], [11, 2.4, 25.5], [11, -2.4, 32], [9, 2.2, 34],
      [10, 1.9, 29], [10, -3.6, 26], [6, 2.4, 22],
    ] as const;
    const missed = cases.filter(([back, side, speed]) => !(run(GT3.spec, back, side, speed) <= ASSIST_TIME));
    expect(missed).toEqual([]);
  });
});

describe('cars on the road', () => {
  /** A car of `kind` at S, with the player's nose swinging into its right rear quarter. */
  const struck = (id: number, kind: number) => {
    const vehicle: Vehicle = { ...createVehicle(id, 1, S, createRandom(id), [], kind), u: 1.9, v: 25, vu: 0, yaw: 0, stun: 0 };
    const [t] = pitTargets([{ ...vehicle, kind: 0 }]);
    const car = {
      ...spawn(S), heading: H, vf: 27, vr: -2,
      x: t!.x - forward.x * (t!.halfLength + 1.4) + right.x * 1.85, z: t!.z - forward.z * (t!.halfLength + 1.4) + right.z * 1.85,
    };
    return { vehicle, car };
  };

  it('spins a traffic car away from the player and stuns it', () => {
    const { vehicle, car } = struck(3, 0);
    const result = trafficPit(GT3.spec, car, vehicle)!;
    expect(result.vehicle.yawRate).toBeGreaterThan(3);
    expect(result.vehicle.vu).toBeLessThan(0);
    expect(result.vehicle.stun).toBeGreaterThan(3);
  });

  it('will not spin a truck, or a car already spinning', () => {
    const heavy = VEHICLES.findIndex((v) => v.mass > PIT_MASS);
    const { vehicle, car } = struck(3, 0);
    expect(trafficPit(GT3.spec, car, { ...vehicle, kind: heavy })).toBeNull();
    expect(trafficPit(GT3.spec, car, { ...vehicle, stun: 2 })).toBeNull();
    expect(pitTargets([{ ...vehicle, kind: heavy }, { ...vehicle, id: -1 }, { ...vehicle, stun: 1 }])).toEqual([]);
  });

  it('takes a police car out and says so, but not a parked one', () => {
    const bus = createEventBus();
    const squad = createSquad(bus);
    const unit = createUnit(5, 'cruiser', S, 1.9, 0, 25, 0, 2);
    const swerving = (vr: number): CarState => ({
      ...spawn(S), heading: H, vf: 27, vr,
      x: lateralX(S, 1.9) - forward.x * 4 + right.x * 1.85, z: -S - forward.z * 4 + right.z * 1.85,
    });
    const car = swerving(-3);
    expect(policePit(GT3.spec, car, { ...unit, role: 'parked' })).toBeNull();
    // A chasing driver rides out a glancing touch.
    expect(policePit(GT3.spec, swerving(-1), unit)).toBeNull();
    squad.place([unit]);
    expect(squad.step(car, DT, GT3.spec, [])).not.toBeNull();
    expect(squad.units[0]!.stun).toBeGreaterThan(4);
    expect(bus.drain()).toEqual([{ type: 'pit', target: 'police', id: 5 }]);
  });

  it('hands the wheel back on the brakes or on steering away', () => {
    const none = { steer: 0, throttle: 1, brake: 0, handbrake: false, shiftUp: false, shiftDown: false };
    expect(cancels(none, 1)).toBe(false);
    expect(cancels({ ...none, steer: -1 }, 1)).toBe(false);
    expect(cancels({ ...none, steer: 1 }, 1)).toBe(true);
    expect(cancels({ ...none, steer: -1 }, -1)).toBe(true);
    expect(cancels({ ...none, brake: 1 }, 1)).toBe(true);
  });
});

describe('closed road', () => {
  const near = (unseen: boolean) => {
    const traffic = createTraffic(() => unseen, 20261127, 'busy');
    traffic.step(spawn(S), 0.5, GT3.spec);
    const before = traffic.vehicles;
    const spot = before[0]!.s;
    traffic.closed = spot;
    traffic.step(spawn(S), 0.5, GT3.spec);
    return traffic.vehicles.filter((v) => Math.abs(v.s - spot) < CLOSED_REACH - 25).length;
  };

  it('holds approaching traffic short of the closed spot', () => {
    const traffic = createTraffic(() => false);
    const coming = { ...createVehicle(1, -1, S + 110, createRandom(1), [], 0), u: -1.9, v: 25, cruise: 25 };
    traffic.place([coming]);
    traffic.closed = S;
    for (let i = 0; i < 12 / DT; i++) traffic.step(spawn(S - 400), DT, GT3.spec);
    expect(traffic.vehicles[0]!.s).toBeGreaterThan(S + CLOSED_HOLD);
    expect(traffic.vehicles[0]!.v).toBeLessThan(1);
  });

  it('backs stopped traffic out of the closed spot, in a queue, without overlapping', () => {
    const traffic = createTraffic(() => false);
    const queued = [0, 9, 18].map((ahead, i) => ({ ...createVehicle(i + 1, -1, S + ahead, createRandom(i + 1), [], 0), u: -1.9, v: 0 }));
    traffic.place(queued);
    traffic.closed = S;
    let tightest = Infinity;
    for (let i = 0; i < 30 / DT; i++) {
      traffic.step(spawn(S - 400), DT, GT3.spec);
      const [a, b, c] = traffic.vehicles.map((v) => v.s).sort((x, y) => x - y);
      tightest = Math.min(tightest, b! - a!, c! - b!);
    }
    for (const car of traffic.vehicles) expect(car.s).toBeGreaterThanOrEqual(S + CLOSED_HOLD);
    expect(tightest).toBeGreaterThan(4.5);
  });

  it('clears unseen traffic near the closed spot and leaves what can be seen', () => {
    expect(near(true)).toBe(0);
    expect(near(false)).toBeGreaterThan(0);
  });
});
