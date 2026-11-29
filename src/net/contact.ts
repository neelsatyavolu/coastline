/**
 * Contact between two players' cars. Each browser moves its own car; the result
 * for the other one is only its best guess until that player's next pose.
 */
import type { CarSpec } from '../car/catalog/types';
import type { CarState } from '../car/physics';
import { clamp } from '../core/math';
import { overlap, playerBox } from '../traffic/sim/collision';

/** Bounce: some at a nudge, very little once metal gives, as with real cars. */
const restitution = (closing: number): number => Math.max(0.08, 0.3 - closing * 0.012);
const FRICTION = 0.3;
const MAX_YAW = 2.6;
/** Most a single hit reported by the other player may change this car's speed, m/s. */
export const MAX_SHOVE = 25;

export type Moving = Pick<CarState, 'x' | 'z' | 'heading' | 'vf' | 'vr' | 'yawRate'>;

/** A change in speed along the world axes, and in turning. */
export interface Push {
  readonly dvx: number;
  readonly dvz: number;
  readonly dyaw: number;
}

export interface Bump<T extends Moving> {
  readonly car: T;
  readonly other: Moving;
  readonly push: Push;
  /** Closing speed along the contact normal, m/s. */
  readonly closing: number;
}

const velocity = ({ heading, vf, vr }: Moving): [number, number] => [
  Math.sin(heading) * vf + Math.cos(heading) * vr,
  -Math.cos(heading) * vf + Math.sin(heading) * vr,
];

/** The car with its body-frame speeds set from a world velocity. */
const moving = <T extends Moving>(car: T, vx: number, vz: number, yawRate: number): T => {
  const sin = Math.sin(car.heading);
  const cos = Math.cos(car.heading);
  return { ...car, vf: vx * sin - vz * cos, vr: vx * cos + vz * sin, yawRate: clamp(yawRate, -MAX_YAW, MAX_YAW) };
};

/** What turned `before` into `after`. */
export function changeIn(before: Moving, after: Moving): Push {
  const [ax, az] = velocity(before);
  const [bx, bz] = velocity(after);
  return { dvx: bx - ax, dvz: bz - az, dyaw: after.yawRate - before.yawRate };
}

/** Metres moved per m/s of a reported hit, so the struck side can be told. */
const NUDGE = 0.001;

/** Applies a hit the other player saw. */
export function shove<T extends Moving>(car: T, { dvx, dvz, dyaw }: Push): T {
  const size = Math.hypot(dvx, dvz);
  const scale = size > MAX_SHOVE ? MAX_SHOVE / size : 1;
  const [vx, vz] = velocity(car);
  const struck = moving(car, vx + dvx * scale, vz + dvz * scale, car.yawRate + dyaw);
  return { ...struck, x: car.x + dvx * scale * NUDGE, z: car.z + dvz * scale * NUDGE };
}

/** Pushes the two apart and exchanges momentum, or returns null if not touching. */
export function bump<T extends Moving>(own: CarSpec, car: T, theirs: CarSpec, other: Moving): Bump<T> | null {
  const hit = overlap(playerBox(own, car), playerBox(theirs, other));
  if (!hit) return null;
  let [ax, az] = velocity(car);
  let [bx, bz] = velocity(other);
  let aw = car.yawRate;
  let bw = other.yawRate;
  const invA = 1 / own.mass;
  const invB = 1 / theirs.mass;
  const invIA = 1 / own.yawInertia;
  const invIB = 1 / theirs.yawInertia;
  // Arms from each centre to the contact, turned a quarter so a dot gives torque.
  const rax = -(hit.z - car.z);
  const raz = hit.x - car.x;
  const rbx = -(hit.z - other.z);
  const rbz = hit.x - other.x;

  const relative = (): [number, number] =>
    [ax + rax * aw - (bx + rbx * bw), az + raz * aw - (bz + rbz * bw)];
  const impulse = (x: number, z: number): number => {
    const [vx, vz] = relative();
    const la = rax * x + raz * z;
    const lb = rbx * x + rbz * z;
    return -(vx * x + vz * z) / (invA + invB + la * la * invIA + lb * lb * invIB);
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
  const [wasX, wasZ] = [bx, bz];
  if (closing > 0) {
    const j = impulse(hit.nx, hit.nz) * (1 + (closing > 1 ? restitution(closing) : 0));
    apply(hit.nx, hit.nz, j);
    apply(-hit.nz, hit.nx, clamp(impulse(-hit.nz, hit.nx), -j * FRICTION, j * FRICTION));
  }

  // Separate them, the lighter one giving more ground.
  const share = invA / (invA + invB);
  const depth = hit.depth + 0.004;
  const mine = moving(car, ax, az, aw);
  const them = moving(other, bx, bz, bw);
  return {
    closing,
    car: { ...mine, x: car.x + hit.nx * depth * share, z: car.z + hit.nz * depth * share },
    other: { ...them, x: other.x - hit.nx * depth * (1 - share), z: other.z - hit.nz * depth * (1 - share) },
    push: { dvx: bx - wasX, dvz: bz - wasZ, dyaw: them.yawRate - other.yawRate },
  };
}
