/** Rigid-body contact between the player's car and a police unit, as for traffic. */
import { clamp, wrapAngle } from '../core/math';
import type { CarState } from '../car/physics';
import type { CarSpec } from '../car/catalog/types';
import { SPUN, pitContact, pitOutcome, type PitTarget } from '../car/pit';
import { overlap, playerBox } from '../traffic/sim/collision';
import { roadHeading } from '../world/road';
import { UNIT_SIZE, keepInside, unitBox, worldHeading, type Unit } from './driver';

const RESTITUTION = 0.2;
const FRICTION = 0.3;
/** A parked car's tyres and handbrake resist being shoved. */
const PARKED_MASS = 2.2;
/**
 * A chasing driver braces for contact and drives back into it: in a shove its
 * car counts this much heavier, plus this much per wanted level.
 */
const BRACED_MASS = 1.3;
const BRACED_PER_LEVEL = 0.2;
/** A rammer drives through the hit instead of giving way: it counts this much heavier. */
const RAMMING = 1.6;
/** The car in front of the player is on its brakes, so a push from behind moves it this many times less. */
const ANCHORED = 3;
/** The move across the road it takes to PIT a chasing car, m/s, and how much more per level. */
const BRACED_PIT = 1.5;
const BRACED_PIT_PER_LEVEL = 0.3;
/** Closing speed that knocks a chasing car out, m/s, and how much more per level. */
const KNOCKED = 5;
const KNOCKED_PER_LEVEL = 1.5;

export interface Bump {
  readonly car: CarState;
  readonly unit: Unit;
  /** Closing speed along the contact normal, m/s. */
  readonly closing: number;
}

export const asTarget = (unit: Unit): PitTarget => {
  const heading = worldHeading(unit);
  return { ...unitBox(unit), id: unit.id, vx: Math.sin(heading) * unit.v, vz: -Math.cos(heading) * unit.v };
};

/** A PIT on this unit, if that is what this touch is: it spins out and the player drives on. */
export function pit(own: CarSpec, player: CarState, unit: Unit): Bump | null {
  // A parked car has its handbrake on.
  if (unit.role === 'parked' || unit.stun > 0) return null;
  const target = asTarget(unit);
  const hit = overlap(playerBox(own, player), target);
  // A chasing driver keeps its car straight through a glancing touch: it takes a real swerve into its quarter.
  const side = hit && pitContact(own, player, target, hit, unit.role === 'chase' ? BRACED_PIT + unit.level * BRACED_PIT_PER_LEVEL : undefined);
  if (!hit || !side) return null;
  return {
    closing: SPUN.push,
    car: pitOutcome(player, target, side, hit),
    unit: { ...unit, v: unit.v * SPUN.kept, side: -side * SPUN.push, spin: side * SPUN.yawRate, stun: SPUN.police, nudge: Math.min(0, unit.nudge) },
  };
}

/** Headings further apart than this are not one car PITting another, radians. */
const PIT_HEADING = 0.6;
/** Slowest the police car's nose may be moving into the player's side for a PIT, m/s. */
const PIT_INTO = 0.8;

/**
 * A police PIT, as on a real road: the unit's front corner, its car mostly
 * behind the player's and off to one side, steered into the player's rear
 * quarter while both go the same way. A hit from beside or ahead is a shunt.
 */
export function pitsPlayer(own: CarSpec, player: CarState, unit: Unit): boolean {
  const body = playerBox(own, player);
  const box = unitBox(unit);
  const hit = overlap(body, box);
  if (!hit) return false;
  const heading = worldHeading(unit);
  if (Math.abs(wrapAngle(heading - player.heading)) > PIT_HEADING || unit.v < 0) return false;
  const sin = Math.sin(player.heading);
  const cos = Math.cos(player.heading);
  // Points in the player's frame: along its nose, across to its right.
  const frame = (x: number, z: number) => ({ along: (x - body.x) * sin - (z - body.z) * cos, across: (x - body.x) * cos + (z - body.z) * sin });
  const touch = frame(hit.x, hit.z);
  const middle = frame(box.x, box.z);
  const half = UNIT_SIZE[unit.kind].halfLength;
  const nose = frame(box.x + Math.sin(heading) * half, box.z - Math.cos(heading) * half);
  // On the player's back half, from a car whose middle is well behind the player's and whose nose is not far past it.
  if (touch.along > 0) return false;
  if (middle.along > -body.halfLength * 0.35 || nose.along > body.halfLength * 0.4) return false;
  if (Math.abs(middle.across) < body.halfWidth * 0.5) return false;
  // Its nose moving in towards the player, faster than the player moves away.
  const side = Math.sign(middle.across);
  const theirs = { x: Math.sin(heading) * unit.v, z: -Math.cos(heading) * unit.v };
  const into = -side * ((theirs.x * cos + theirs.z * sin) - (player.vr));
  return into >= PIT_INTO;
}

/** `steady`: the player is spinning from a police PIT, and the units round it are ready for the knock. */
export function bump(own: CarSpec, player: CarState, unit: Unit, steady = false): Bump | null {
  const box = unitBox(unit);
  const hit = overlap(playerBox(own, player), box);
  if (!hit) return null;
  const size = UNIT_SIZE[unit.kind];
  const chasing = unit.role === 'chase' && unit.stun === 0;
  const braced = BRACED_MASS + unit.level * BRACED_PER_LEVEL;
  const ramming = unit.role === 'ram' && unit.stun === 0;
  const mass = size.mass * (unit.role === 'parked' ? PARKED_MASS : ramming ? RAMMING : chasing ? braced * (unit.slot === 1 ? ANCHORED : 1) : 1);
  const heading = worldHeading(unit);
  const hs = Math.sin(heading);
  const hc = Math.cos(heading);

  const sin = Math.sin(player.heading);
  const cos = Math.cos(player.heading);
  let ax = sin * player.vf + cos * player.vr;
  let az = -cos * player.vf + sin * player.vr;
  let aw = player.yawRate;
  let bx = hs * unit.v + hc * unit.side;
  let bz = -hc * unit.v + hs * unit.side;
  let bw = unit.spin;

  const invA = 1 / own.mass;
  const invB = 1 / mass;
  const invIA = 1 / own.yawInertia;
  const invIB = 12 / (mass * ((size.halfLength * 2) ** 2 + (size.halfWidth * 2) ** 2) * 1.15);
  const rax = -(hit.z - player.z);
  const raz = hit.x - player.x;
  const rbx = -(hit.z - box.z);
  const rbz = hit.x - box.x;

  const relative = (): [number, number] => [ax + rax * aw - (bx + rbx * bw), az + raz * aw - (bz + rbz * bw)];
  const push = (x: number, z: number): number => {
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
  if (closing > 0) {
    const j = push(hit.nx, hit.nz) * (1 + (closing > 1 ? RESTITUTION : 0));
    apply(hit.nx, hit.nz, j);
    const scrub = clamp(push(-hit.nz, hit.nx), -j * FRICTION, j * FRICTION);
    apply(-hit.nz, hit.nx, scrub);
  }

  const share = invA / (invA + invB);
  const depth = hit.depth + 0.004;
  const awayX = -hit.nx * depth * (1 - share);
  const awayZ = -hit.nz * depth * (1 - share);
  const road = roadHeading(unit.s);
  const ds = awayX * Math.sin(road) - awayZ * Math.cos(road);
  const du = awayX * Math.cos(road) + awayZ * Math.sin(road);
  const knocked = !(steady && chasing) && closing > (chasing ? KNOCKED + unit.level * KNOCKED_PER_LEVEL : 2.5);
  const moved = keepInside({
    ...unit,
    s: unit.s + ds,
    u: unit.u + du,
    v: bx * hs - bz * hc,
    side: bx * hc + bz * hs,
    spin: clamp(bw, -2.5, 2.5),
    stun: Math.max(unit.stun, knocked ? Math.min(4, 0.8 + closing * 0.15) : unit.role === 'parked' ? 0.3 : 0),
  });
  // A unit held by the rail cannot give way, so the player takes its share too.
  const held = moved.u - (unit.u + du);
  const px = player.x + hit.nx * depth * share + (held !== 0 ? Math.cos(road) * held : 0);
  const pz = player.z + hit.nz * depth * share + (held !== 0 ? Math.sin(road) * held : 0);
  return {
    closing,
    unit: moved,
    car: { ...player, x: px, z: pz, vf: ax * sin - az * cos, vr: ax * cos + az * sin, yawRate: clamp(aw, -2.6, 2.6) },
  };
}
