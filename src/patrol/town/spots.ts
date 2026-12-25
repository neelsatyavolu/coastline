/** Where calls come in from: beside the town's landmarks, or out on its streets. */
import type { CarSpec } from '../../car/catalog/types';
import { wheelRpm } from '../../car/drivetrain';
import { spawn, type CarState } from '../../car/physics';
import { nearestRoad } from './ground';
import { PROFILES, town, type Road } from './layout';
import { headingOf, sampleAt } from './path';
import type { SiteKind } from './sites';

export interface Spot {
  readonly x: number; readonly z: number; readonly heading: number;
  readonly street: string;
  /** The landmark it is outside, if any. */
  readonly site: SiteKind | null;
}

/** A place on a road, `offset` to the right of its centre, facing along it (`dir` 1) or back (-1). */
export function onRoad(road: Road, s: number, dir: number, offset: number): Omit<Spot, 'site'> {
  const p = sampleAt(road.path, s);
  const tx = p.tx * dir, tz = p.tz * dir;
  return { x: p.x - tz * offset, z: p.z + tx * offset, heading: headingOf(tx, tz), street: road.name };
}

/** A car at `spot` already doing `speed`, in the right gear. */
export function carAt(spec: CarSpec, spot: Pick<Spot, 'x' | 'z' | 'heading'>, speed = 0): CarState {
  const car = spawn(0);
  let gear = 1;
  while (gear < spec.gears.length && wheelRpm(spec, speed, gear) > spec.redlineRpm * 0.8) gear++;
  return {
    ...car, x: spot.x, z: spot.z, heading: spot.heading, vf: speed,
    drivetrain: { ...car.drivetrain, gear, rpm: Math.max(spec.idleRpm, wheelRpm(spec, speed, gear)) },
  };
}

const NEAR = 280;
const FAR = 680;

/** Pulled over by the kerb outside a landmark of one of these kinds a short drive away, facing
 * away from the cruiser; failing that, on some main road. */
export function callSpot(kinds: readonly SiteKind[], from: { x: number; z: number }, random: () => number): Spot {
  const t = town();
  const reach = (x: number, z: number) => Math.hypot(x - from.x, z - from.z);
  const place = (road: Road, s: number, site: SiteKind | null): Spot => {
    const p = sampleAt(road.path, s);
    const dir = p.tx * (p.x - from.x) + p.tz * (p.z - from.z) >= 0 ? 1 : -1;
    // Far enough from the junctions to be clear of the queues at their lines.
    const at = Math.min(Math.max(s, 45), Math.max(45, road.path.length - 45));
    return { ...onRoad(road, at, dir, PROFILES[road.cls].pullOver - 1.3), site };
  };
  const sites = t.sites.filter((site) => kinds.includes(site.kind)).flatMap((site) => {
    const hit = nearestRoad(site.x, site.z, 80);
    const road = hit && t.roads[hit.road]!;
    return hit && road && road.cls !== 'highway' && road.path.length > 110 && reach(site.x, site.z) > NEAR && reach(site.x, site.z) < FAR
      ? [place(road, hit.s, site.kind)] : [];
  });
  if (sites.length) return sites[Math.floor(random() * sites.length)]!;
  const roads = t.roads.filter((road) => {
    const p = sampleAt(road.path, road.path.length / 2);
    return road.cls === 'arterial' && road.path.length > 160 && reach(p.x, p.z) > NEAR && reach(p.x, p.z) < FAR;
  });
  const pool = roads.length ? roads : t.roads.filter((road) => road.cls === 'arterial' && road.path.length > 160);
  const road = pool[Math.floor(random() * pool.length)]!;
  return place(road, road.path.length * (0.35 + random() * 0.3), null);
}

/** How far a road bends between two of its points, radians. */
function bend(road: Road, from: number, to: number): number {
  const a = sampleAt(road.path, from), b = sampleAt(road.path, to);
  return Math.acos(Math.min(1, a.tx * b.tx + a.tz * b.tz));
}

const RUN_UP = 200;

/** Streets a chase can open on: a main road, straight for long enough to settle into it. */
export function openings(): readonly { readonly road: Road; readonly s: number; readonly dir: 1 | -1 }[] {
  return town().roads.filter((road) => road.cls === 'arterial' && road.path.length > RUN_UP + 120)
    .flatMap((road) => ([1, -1] as const).map((dir) => ({ road, s: dir > 0 ? 40 : road.path.length - 40, dir })))
    .filter(({ road, s, dir }) => bend(road, s, s + dir * RUN_UP) < 0.25);
}
