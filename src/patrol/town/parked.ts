/**
 * Cars parked on the town's driveways, in front of the garage, and in the strip malls' lots. They are drawn with the
 * traffic fleet and are solid, like the houses.
 */
import { PATROL } from '../../car/catalog/patrol';
import { hash } from '../../core/noise';
import { specOf } from '../../traffic/specs';
import type { Vehicle } from '../../traffic/sim/state';
import { BAY, ENTRANCE, entrancesOf } from './entrances';
import { frontYard } from './frontYard';
import { PROFILES, SegmentIndex, town } from './layout';

export interface Parked {
  readonly vehicle: Vehicle;
  readonly x: number;
  readonly z: number;
  /** Half the car's width and length, and the yaw of the box they describe. */
  readonly hw: number;
  readonly hd: number;
  readonly yaw: number;
  /** A cruiser outside the police station, drawn by the patrol rather than the traffic. */
  readonly police: boolean;
}

/** Sedan, hatchback, SUV, pickup and van, the cars people keep at home. */
const KINDS = [0, 0, 1, 2, 2, 3, 3, 4];
const SHARE = 0.55;
/** A driveway must be at least this long to take a car clear of the sidewalk. */
const ROOM = 6.5;

/** Depth of a painted bay in a mall's lot, and the share of bays taken. */
const BAY_DEPTH = 5.2;
const LOT_SHARE = 0.5;
/** Cruisers in the bays nearest the police station's door. */
const CRUISERS = 4;

let parked: readonly Parked[] | null = null;

/** Adds a car parked at x, z: its box lies along `yaw`'s Z axis, its nose points along `heading`. */
function place(cars: Parked[], x: number, z: number, yaw: number, heading: number, kind: number, seed: number, police = false) {
  const spec = specOf(kind);
  cars.push({
    x, z, yaw, police, hw: police ? PATROL.spec.halfWidth : spec.width / 2, hd: police ? PATROL.spec.halfLength : spec.length / 2,
    vehicle: {
      id: 1_000_000 + cars.length, kind, dir: 1, s: -z, u: x, v: 0, vu: 0, yaw: heading, yawRate: 0,
      paint: Math.floor(hash(seed, 34) * spec.paints.length), plate: Math.floor(hash(seed, 35) * 8),
      cruise: 0, bias: 0, accel: 0, stun: 0, held: 0, wheel: 0, lane: 0, since: 0,
    },
  });
}

export function parkedCars(): readonly Parked[] {
  if (parked) return parked;
  const t = town();
  const roads = new SegmentIndex(t.roads.map((r) => r.path), 40);
  t.roads.forEach((r) => roads.add(r.id));
  const cars: Parked[] = [];
  for (const h of t.lots) {
    if (h.kind !== 'house' || h.backs || hash(h.seed, 31) > SHARE) continue;
    const hit = roads.nearest(h.x, h.z, 60);
    if (!hit) continue;
    const kind = KINDS[Math.floor(hash(h.seed, 32) * KINDS.length)]!;
    const spec = specOf(kind);
    // The same garage side as the scenery's driveway.
    const side = (hash(h.seed) > 0.5 ? 1 : -1) * h.hw * 0.55;
    const yard = frontYard(t, h, hit.distance - h.hd - PROFILES[t.roads[hit.road]!.cls].walk);
    if (Math.min(yard.room(side - spec.width / 2), yard.room(side + spec.width / 2)) < ROOM) continue;
    const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
    const out = h.hd + 1 + spec.length / 2;
    const x = h.x + c * side + s * out, z = h.z - s * side + c * out;
    // Nosed in to the garage, or backed in ready to leave.
    const heading = Math.atan2(-s, c) + (hash(h.seed, 33) < 0.3 ? Math.PI : 0);
    place(cars, x, z, h.yaw, heading, kind, h.seed);
  }
  // Shoppers' cars in the painted bays of the strip-mall lots, nosed in toward the lot's edge.
  const station = t.sites.find((site) => site.kind === 'police');
  t.pads.forEach((pad, n) => {
    const police = !!station && Math.hypot(pad.x - station.x, pad.z - station.z) < pad.hd + station.hd + 1;
    const c = Math.cos(pad.yaw), s = Math.sin(pad.yaw);
    const ways = entrancesOf(pad);
    for (const row of [-1, 1]) {
      const b = row * (pad.hd - BAY_DEPTH / 2 - 0.8);
      // Between the painted lines, which fall on whole multiples of a bay's width.
      for (let a = Math.ceil(-pad.hw / BAY) * BAY + BAY / 2; a < pad.hw - BAY / 2; a += BAY) {
        // The far row stands against the building.
        if (row > 0 && ways.some((way) => Math.abs(a - way) < ENTRANCE / 2)) continue;
        const middle = police && Math.abs(a) < BAY * CRUISERS / 2;
        const cruiser = middle && row < 0;
        // Nobody parks in front of them.
        if (middle && !cruiser) continue;
        const seed = n * 4099 + Math.round(a * 10) * 3 + row;
        if (!cruiser && hash(seed, 41) > LOT_SHARE) continue;
        const kind = KINDS[Math.floor(hash(seed, 42) * KINDS.length)]!;
        const x = pad.x + c * a + s * b, z = pad.z - s * a + c * b;
        const nose = row * (hash(seed, 43) < 0.2 ? -1 : 1);
        place(cars, x, z, pad.yaw, Math.atan2(s * nose, -c * nose), kind, seed, cruiser);
      }
    }
  });
  return parked = cars;
}
