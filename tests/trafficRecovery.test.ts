import { describe, expect, it } from 'vitest';
import { initialDrivetrain } from '../src/car/drivetrain';
import { landLimit } from '../src/car/barriers';
import { spawn, speedOf, stepCar, NO_CONTROLS } from '../src/car/physics';
import { STEP } from '../src/game/simulation';
import { overlap, playerBox, vehicleBox } from '../src/traffic/sim/collision';
import { drive, separate } from '../src/traffic/sim/driver';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';
import { halfLength, halfWidth, type Player, type Vehicle } from '../src/traffic/sim/state';
import { createTraffic } from '../src/traffic/sim/traffic';
import { BARRIER_SEA } from '../src/world/road';
import { GT3 } from '../src/car/catalog/gt3';

const random = createRandom(5);
const car = (id: number, s: number, patch: Partial<Vehicle> = {}): Vehicle => {
  const base = createVehicle(id, patch.dir ?? 1, s, random, [], patch.kind ?? 0);
  return { ...base, bias: 0, u: 1.9 * (patch.dir ?? 1), ...patch };
};
const run = (cars: Vehicle[], seconds: number, player: Player | null = null, watch?: (a: Vehicle[], b: Vehicle[]) => void): Vehicle[] => {
  let list = cars;
  for (let t = 0; t < seconds / STEP; t++) {
    const before = list;
    list = separate(before.map((c) => drive(c, before, player, STEP)));
    watch?.(before, list);
  }
  return list;
};
const touching = (a: Vehicle, b: Vehicle): boolean =>
  Math.abs(a.u - b.u) < halfWidth(a) + halfWidth(b) && Math.abs(a.s - b.s) < halfLength(a) + halfLength(b);

describe('a car left in the wrong lane', () => {
  it('gets itself home so both lanes flow again', () => {
    for (const yaw of [0, 2.4]) {
      let hits = 0;
      const [stray, oncoming] = run(
        [car(1, 500, { u: -1.9, v: 0, cruise: 22, yaw }), car(2, 540, { dir: -1, v: 20, cruise: 22 })], 20, null,
        (_, [a, b]) => { if (touching(a!, b!)) hits++; },
      );
      expect(stray!.u).toBeGreaterThan(1);
      expect(stray!.v).toBeGreaterThan(5);
      expect(oncoming!.v).toBeGreaterThan(5);
      expect(Math.abs(stray!.yaw)).toBeLessThan(0.2);
      expect(hits).toBe(0);
    }
  });
});

describe('merging back from the turnout', () => {
  it('never jumps a vehicle along the road', () => {
    let jump = 0;
    run([car(1, 302, { u: 4.45, v: 11, cruise: 20 }), car(2, 300, { v: 11, cruise: 22 })], 12, null, (before, after) => {
      after.forEach((c, i) => { jump = Math.max(jump, Math.abs(c.s - before[i]!.s)); });
    });
    expect(jump).toBeLessThan(0.3);
  });

  it('waits for the car alongside and then merges', () => {
    let hits = 0;
    const [merger] = run([car(1, 302, { u: 4.45, v: 11, cruise: 20 }), car(2, 300, { v: 11, cruise: 22 })], 25, null,
      (_, [a, b]) => { if (touching(a!, b!)) hits++; });
    expect(merger!.u).toBeLessThan(2.4);
    expect(hits).toBe(0);
  });
});

describe('knocked vehicles and barriers', () => {
  const reach = (c: Vehicle): number => halfWidth(c) * Math.abs(Math.cos(c.yaw)) + halfLength(c) * Math.abs(Math.sin(c.yaw));

  it('keeps a sideways camper wholly inside both rails', () => {
    for (const [u, vu] of [[5.4, 6], [-4.4, -6]] as const) {
      run([car(1, 1001, { kind: 5, u, vu, yaw: 1.45, stun: 3, v: 2 })], 3, null, (_, [c]) => {
        expect(c!.u + reach(c!)).toBeLessThanOrEqual(BARRIER_SEA + 0.01);
        expect(c!.u - reach(c!)).toBeGreaterThanOrEqual(landLimit(c!.s) - 0.01);
      });
    }
  });

  it('holds after the player shoves it', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 1004, { kind: 5, u: 3.6, v: 0, yaw: 1.45, cruise: 0.01 })], true);
    let me = { ...spawn(1000, 3), vf: 18, drivetrain: { ...initialDrivetrain, gear: 2 } };
    for (let i = 0; i < 360; i++) {
      me = stepCar(me, { ...NO_CONTROLS, throttle: 1 }, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, STEP).car;
      me = traffic.step(me, STEP, GT3.spec)?.car ?? me;
      const c = traffic.vehicles[0]!;
      expect(c.u + reach(c)).toBeLessThanOrEqual(BARRIER_SEA + 0.01);
    }
  });
});

describe('shoving a stopped camper', () => {
  it('does not drag the player to a crawl under full throttle', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 8040, { kind: 5, v: 0, cruise: 0.01 })], true);
    let me = { ...spawn(8025), vf: 17, drivetrain: { ...initialDrivetrain, gear: 2 } };
    let hit = false;
    for (let i = 0; i < 120 * 5; i++) {
      me = stepCar(me, { ...NO_CONTROLS, throttle: 1 }, { spec: GT3.spec, assist: 'full', transmission: 'auto' }, STEP).car;
      const contact = traffic.step(me, STEP, GT3.spec);
      if (contact) { me = contact.car; hit = true; }
    }
    expect(hit).toBe(true);
    expect(speedOf(me)).toBeGreaterThan(7);
  });
});

describe('awkward arrangements', () => {
  it('frees two campers that stopped nose to nose just over the middle', () => {
    const [a, b] = run([car(1, 20, { kind: 5, u: 0.45, v: 0, cruise: 20 }), car(2, 28, { kind: 5, dir: -1, v: 0, cruise: 20 })], 20);
    expect(a!.v).toBeGreaterThan(3);
    expect(b!.v).toBeGreaterThan(3);
  });

  it('lets one of two drivers merging abreast go first', () => {
    const [a, b] = run([car(1, 300, { u: 0.8, v: 11, cruise: 22 }), car(2, 300, { u: 3.05, v: 11, cruise: 22 })], 30,
      null, (_, [x, y]) => { expect(touching(x!, y!)).toBe(false); });
    expect(Math.abs(a!.u - 1.9)).toBeLessThan(0.3);
    expect(Math.abs(b!.u - 1.9)).toBeLessThan(0.3);
  });

  it('stops short of a vehicle lying across the road', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 40, { kind: 5, u: -0.6, v: 0, yaw: Math.PI / 2, stun: 30 }), car(2, 14, { v: 10, cruise: 14 })]);
    const far = { ...spawn(400) };
    for (let i = 0; i < 600; i++) {
      traffic.step(far, STEP, GT3.spec);
      const [wreck, other] = traffic.vehicles;
      expect(overlap(vehicleBox(wreck!), vehicleBox(other!))).toBeNull();
    }
  });

  it('keeps clear of a car it does not drive, such as a rival stopped in the lane', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 14, { v: 20, cruise: 20 })]);
    const rival = car(-1, 200, { v: 0, cruise: 0.01 });
    traffic.others = [rival];
    const far = { ...spawn(-400) };
    for (let i = 0; i < 30 / STEP; i++) {
      traffic.step(far, STEP, GT3.spec);
      expect(overlap(vehicleBox(traffic.vehicles[0]!), vehicleBox(rival))).toBeNull();
    }
    // It goes round or waits; it never moves the rival.
    expect(traffic.vehicles.some((v) => v.id === rival.id)).toBe(false);
  });

  it('pushes the player off a vehicle that is pinned against the rail', () => {
    const traffic = createTraffic(() => true);
    traffic.place([car(1, 500, { u: BARRIER_SEA - 0.93, v: 0, cruise: 0.01 })], true);
    const me = { ...spawn(500, BARRIER_SEA - 0.93 - 1.75), vr: 1.5 };
    const after = traffic.step(me, STEP, GT3.spec)!.car;
    expect(overlap(playerBox(GT3.spec, after), vehicleBox(traffic.vehicles[0]!))?.depth ?? 0).toBeLessThan(0.03);
  });
});
