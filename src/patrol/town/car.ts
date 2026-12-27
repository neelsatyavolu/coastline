/** A car of the town's traffic, and how it sits on the lanes and turns of the road graph. */
import { PATROL } from '../../car/catalog/patrol';
import type { CarSpec } from '../../car/catalog/types';
import { wrapAngle } from '../../core/math';
import type { Vehicle } from '../../traffic/sim/state';
import { VEHICLES } from '../../traffic/specs';
import { PROFILES, town, type Road } from './layout';
import { bezier3, makePath, sampleAt, type Path, type Sample } from './path';

// Only collision dimensions, inertia and mass are read by bump.
export const bodies: CarSpec[] = VEHICLES.map(({ width, length, mass }) => ({
  ...PATROL.spec, mass, halfLength: length / 2, halfWidth: width / 2,
  bodyAhead: 0, yawInertia: mass * (length ** 2 + width ** 2) / 15,
}));

export type Dir = 1 | -1;
export interface Turn { path: Path; node: number; approach: string; road: number; dir: Dir; lane: number; speed: number }
export interface Plan { road: number; dir: Dir; lane: number; left: boolean }
/** How a driver means to get by something standing in the way: how far across, and how far there is until it. */
export interface Round { target: number; gap: number }
export interface Car {
  vehicle: Vehicle;
  road: number; dir: Dir; lane: number;
  /** Distance travelled along the lane, or along the turn path while turning. */
  s: number;
  turn: Turn | null;
  plan: Plan | null;
  v: number; cruise: number;
  shift: number; shiftV: number;
  /** The lane it is still moving out of, or -1. */
  leaving: number;
  /** Seconds left of pulling over. */
  hold: number;
  headOn: boolean;
  honked: number;
  x: number; z: number; heading: number;
  /** Angle the body is turned off the lane while it moves across, radians. */
  lean: number;
  /** The turn it will make at the end of its lane, once it has looked that far. */
  next: Turn | null;
  round: Round | null;
  /** When it looks again. */
  look: number;
  /** Seconds it has stood in front of something, or in a junction. */
  waited: number;
}
/** Everything on the road that is not on the lanes: the cruiser, the suspect, police and wrecks. */
export interface Obstacle {
  x: number; z: number; vx: number; vz: number; halfLength: number; halfWidth: number;
  heading: number; police: boolean; player: boolean; id: number;
  /** Standing, or as good as. */
  still: boolean;
}

const scratch: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

/** Where a lane is at a distance along it, and which way it points. */
export function lanePoint(road: Road, dir: Dir, s: number, offset: number) {
  const p = sampleAt(road.path, dir > 0 ? s : road.path.length - s, scratch);
  const tx = p.tx * dir, tz = p.tz * dir;
  return { x: p.x - tz * offset, z: p.z + tx * offset, tx, tz };
}

export const endNode = (road: Road, dir: Dir) => dir > 0 ? road.to : road.from;

/** The path a car takes through the junction ahead, to where it plans to go. */
export function turnFor(car: Car, road: Road): Turn {
  const t = town();
  const next = t.roads[car.plan!.road]!;
  const nodeId = endNode(road, car.dir);
  const node = t.nodes[nodeId]!;
  const uTurn = next.id === road.id;
  const setback = uTurn ? 14 : node.radius;
  const a = lanePoint(road, car.dir, road.path.length - setback, PROFILES[road.cls].lanes[car.lane]!);
  const ax = a.x, az = a.z, atx = a.tx, atz = a.tz;
  const b = lanePoint(next, car.plan!.dir, setback, PROFILES[next.cls].lanes[car.plan!.lane]!);
  const span = Math.hypot(b.x - ax, b.z - az);
  const c = uTurn ? 17 : span * 0.42;
  const path = makePath(bezier3(ax, az, ax + atx * c, az + atz * c, b.x - b.tx * c, b.z - b.tz * c, b.x, b.z, 1.5));
  const angle = Math.abs(wrapAngle(Math.atan2(b.tx, -b.tz) - Math.atan2(atx, -atz)));
  const radius = angle < 0.2 ? 200 : Math.max(5, span / (2 * Math.sin(Math.min(angle, 3) / 2)));
  return { path, node: nodeId, approach: `${road.id}:${car.dir}`, road: next.id, dir: car.plan!.dir, lane: car.plan!.lane,
    speed: Math.min(PROFILES[next.cls].speed, Math.sqrt(3.6 * radius)) };
}
