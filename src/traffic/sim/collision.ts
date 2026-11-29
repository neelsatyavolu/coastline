/** Rigid-body contact between the player's car and a traffic vehicle. */
import { clamp } from '../../core/math';
import type { CarState } from '../../car/physics';
import { bodyAhead, type CarSpec } from '../../car/catalog/types';
import { SPUN, pitContact, pitOutcome, type PitTarget } from '../../car/pit';
import { roadHeading } from '../../world/road';
import { specOf } from '../specs';
import { headingOf, worldX, type Vehicle } from './state';

const RESTITUTION = 0.22;
const FRICTION = 0.3;

export interface Box {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

export interface Overlap {
  /** Unit vector from the second box towards the first. */
  readonly nx: number;
  readonly nz: number;
  readonly depth: number;
  /** Where they touch. */
  readonly x: number;
  readonly z: number;
}

type Point = readonly [number, number];

const axes = (box: Box): [Point, Point] => {
  const sin = Math.sin(box.heading);
  const cos = Math.cos(box.heading);
  return [[sin, -cos], [cos, sin]];
};

const corners = (box: Box): Point[] => {
  const [f, r] = axes(box);
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [
    box.x + f[0] * a! * box.halfLength + r[0] * b! * box.halfWidth,
    box.z + f[1] * a! * box.halfLength + r[1] * b! * box.halfWidth,
  ]);
};

const inside = (box: Box, p: Point): boolean => {
  const [f, r] = axes(box);
  const dx = p[0] - box.x;
  const dz = p[1] - box.z;
  return Math.abs(dx * f[0] + dz * f[1]) <= box.halfLength + 0.02
    && Math.abs(dx * r[0] + dz * r[1]) <= box.halfWidth + 0.02;
};

/** Separating-axis test of two rectangles on the ground plane. */
export function overlap(a: Box, b: Box): Overlap | null {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const reach = Math.hypot(a.halfLength, a.halfWidth) + Math.hypot(b.halfLength, b.halfWidth);
  if (dx * dx + dz * dz > reach * reach) return null;
  const [af, ar] = axes(a);
  const [bf, br] = axes(b);
  let depth = Infinity;
  let nx = 0;
  let nz = 0;
  for (const [x, z] of [af, ar, bf, br]) {
    const extent = (box: Box, f: Point, r: Point): number =>
      box.halfLength * Math.abs(f[0] * x + f[1] * z) + box.halfWidth * Math.abs(r[0] * x + r[1] * z);
    const along = dx * x + dz * z;
    const shared = extent(a, af, ar) + extent(b, bf, br) - Math.abs(along);
    if (shared <= 0) return null;
    if (shared < depth) {
      depth = shared;
      const side = along < 0 ? -1 : 1;
      nx = x * side;
      nz = z * side;
    }
  }
  const touching = [...corners(a).filter((p) => inside(b, p)), ...corners(b).filter((p) => inside(a, p))];
  const x = touching.length ? touching.reduce((n, p) => n + p[0], 0) / touching.length : (a.x + b.x) / 2;
  const z = touching.length ? touching.reduce((n, p) => n + p[1], 0) / touching.length : (a.z + b.z) / 2;
  return { nx, nz, depth, x, z };
}

/** Distance from a point to the nearest part of a rectangle; 0 inside it. */
const distanceTo = (box: Box, p: Point): number => {
  const [f, r] = axes(box);
  const dx = p[0] - box.x;
  const dz = p[1] - box.z;
  return Math.hypot(
    Math.max(0, Math.abs(dx * f[0] + dz * f[1]) - box.halfLength),
    Math.max(0, Math.abs(dx * r[0] + dz * r[1]) - box.halfWidth),
  );
};

/** Clear distance between two rectangles that are not overlapping. */
export const clearance = (a: Box, b: Box): number =>
  Math.min(...corners(a).map((p) => distanceTo(b, p)), ...corners(b).map((p) => distanceTo(a, p)));

export interface Contact {
  readonly player: CarState;
  readonly vehicle: Vehicle;
  /** Closing speed along the contact normal, m/s. */
  readonly closing: number;
}

export const playerBox = (spec: CarSpec, car: Pick<CarState, 'x' | 'z' | 'heading'>): Box => {
  const ahead = bodyAhead(spec);
  return {
    x: car.x + Math.sin(car.heading) * ahead, z: car.z - Math.cos(car.heading) * ahead,
    heading: car.heading, halfLength: spec.halfLength, halfWidth: spec.halfWidth,
  };
};

export const vehicleBox = (car: Vehicle): Box => {
  const spec = specOf(car.kind);
  return { x: worldX(car), z: -car.s, heading: headingOf(car), halfLength: spec.length / 2, halfWidth: spec.width / 2 };
};

/** Heavier than this, a vehicle will not be spun, kg. */
export const PIT_MASS = 3000;

/** A PIT on this vehicle, if that is what this touch is: it spins out and the player drives on. */
export function pit(own: CarSpec, player: CarState, vehicle: Vehicle): Contact | null {
  if (vehicle.stun > 0 || specOf(vehicle.kind).mass > PIT_MASS) return null;
  const box = vehicleBox(vehicle);
  const road = roadHeading(vehicle.s);
  const along = vehicle.v * vehicle.dir;
  const target: PitTarget = {
    ...box, id: vehicle.id,
    vx: Math.sin(road) * along + Math.cos(road) * vehicle.vu, vz: -Math.cos(road) * along + Math.sin(road) * vehicle.vu,
  };
  const hit = overlap(playerBox(own, player), target);
  const side = hit && pitContact(own, player, target, hit);
  if (!hit || !side) return null;
  return {
    closing: SPUN.push,
    player: pitOutcome(player, target, side, hit),
    vehicle: {
      ...vehicle, v: vehicle.v * SPUN.kept, vu: -side * vehicle.dir * SPUN.push,
      yawRate: side * SPUN.yawRate, stun: SPUN.traffic,
    },
  };
}

/** Pushes both apart and exchanges momentum, or returns null if not touching. */
export function collide(own: CarSpec, player: CarState, vehicle: Vehicle): Contact | null {
  const hit = overlap(playerBox(own, player), vehicleBox(vehicle));
  if (!hit) return null;
  const spec = specOf(vehicle.kind);
  const road = roadHeading(vehicle.s);
  const tx = Math.sin(road);
  const tz = -Math.cos(road);
  const px = Math.cos(road);
  const pz = Math.sin(road);

  const sin = Math.sin(player.heading);
  const cos = Math.cos(player.heading);
  let ax = sin * player.vf + cos * player.vr;
  let az = -cos * player.vf + sin * player.vr;
  let aw = player.yawRate;
  const along = vehicle.v * vehicle.dir;
  let bx = tx * along + px * vehicle.vu;
  let bz = tz * along + pz * vehicle.vu;
  let bw = vehicle.yawRate;

  const invA = 1 / own.mass;
  const invB = 1 / spec.mass;
  const invIA = 1 / own.yawInertia;
  const invIB = 12 / (spec.mass * (spec.length ** 2 + spec.width ** 2) * 1.15);
  const vehicleX = worldX(vehicle);
  // Arms from each centre to the contact, turned a quarter so a dot gives torque.
  const rax = -(hit.z - player.z);
  const raz = hit.x - player.x;
  const rbx = -(hit.z + vehicle.s);
  const rbz = hit.x - vehicleX;

  const relative = (): [number, number] =>
    [ax + rax * aw - (bx + rbx * bw), az + raz * aw - (bz + rbz * bw)];
  const push = (x: number, z: number): number => {
    const [vx, vz] = relative();
    const speed = vx * x + vz * z;
    const la = rax * x + raz * z;
    const lb = rbx * x + rbz * z;
    return -speed / (invA + invB + la * la * invIA + lb * lb * invIB);
  };
  const apply = (x: number, z: number, j: number): void => {
    ax += x * j * invA;
    az += z * j * invA;
    aw += (rax * x + raz * z) * j * invIA;
    bx -= x * j * invB;
    bz -= z * j * invB;
    bw -= (rbx * x + rbz * z) * j * invIB;
  };

  const [vx, vz] = relative();
  const closing = Math.max(0, -(vx * hit.nx + vz * hit.nz));
  if (closing > 0) {
    const j = push(hit.nx, hit.nz) * (1 + (closing > 1 ? RESTITUTION : 0));
    apply(hit.nx, hit.nz, j);
    const scrub = clamp(push(-hit.nz, hit.nx), -j * FRICTION, j * FRICTION);
    apply(-hit.nz, hit.nx, scrub);
  }

  // Separate them, the lighter one giving more ground.
  const share = invA / (invA + invB);
  const depth = hit.depth + 0.004;
  const awayX = -hit.nx * depth * (1 - share);
  const awayZ = -hit.nz * depth * (1 - share);
  const knocked = closing > 1.2;
  return {
    closing,
    player: {
      ...player,
      x: player.x + hit.nx * depth * share,
      z: player.z + hit.nz * depth * share,
      vf: ax * sin - az * cos,
      vr: ax * cos + az * sin,
      yawRate: clamp(aw, -2.6, 2.6),
    },
    vehicle: {
      ...vehicle,
      s: vehicle.s + (awayX * tx + awayZ * tz) * Math.cos(road),
      u: vehicle.u + awayX * px + awayZ * pz,
      v: (bx * tx + bz * tz) * vehicle.dir,
      vu: bx * px + bz * pz,
      yawRate: clamp(bw, -3, 3),
      stun: Math.max(vehicle.stun, knocked ? Math.min(6, 1.4 + closing * 0.22) : 0.35),
    },
  };
}
