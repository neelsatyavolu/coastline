/** Where calls come in from: beside the town's landmarks, or out on its streets. */
import type { CarSpec } from '../../car/catalog/types';
import { wheelRpm } from '../../car/drivetrain';
import { spawn, type CarState } from '../../car/physics';
import { nearestRoad } from './ground';
import { PROFILES, town, type Road } from './layout';
import { headingOf, sampleAt } from './path';
import { routeTo } from './route';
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

/** What having to turn round first is worth when choosing which way to face, m. */
const ABOUT_TURN = 160;

/** In the outside lane at a point on a road, facing the quicker way to `target`, or the way the car mostly faced. */
export function backTo(road: Road, s: number, car: CarState, target?: CarState): Omit<Spot, 'site'> {
  const p = sampleAt(road.path, s);
  const faced = Math.sin(car.heading) * p.tx - Math.cos(car.heading) * p.tz >= 0 ? 1 : -1;
  const side = (dir: number) => onRoad(road, s, dir, PROFILES[road.cls].lanes.at(-1)!);
  if (!target) return side(faced);
  const worth = (spot: Omit<Spot, 'site'>) => {
    const route = routeTo(spot, target);
    if (!route) return Infinity;
    const [x0, z0, x1, z1] = route.points as [number, number, number, number];
    const against = Math.sin(spot.heading) * (x1 - x0) - Math.cos(spot.heading) * (z1 - z0) < 0;
    return route.length + (against ? ABOUT_TURN : 0);
  };
  const same = side(faced), other = side(-faced);
  return worth(other) < worth(same) ? other : same;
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

/** Straight-line distances between which a call is looked for first, m. */
const NEAR = 280;
const FAR = 680;
/** The longest drive to a call, if there is a shorter one anywhere, m. */
const DRIVE = 1200;

/** Pulled over by the kerb outside a landmark of one of these kinds a short drive away, facing
 * away from the cruiser; failing that, on some main road. */
export function callSpot(kinds: readonly SiteKind[], from: { x: number; z: number; heading?: number }, random: () => number): Spot {
  const t = town();
  const away = (x: number, z: number) => Math.hypot(x - from.x, z - from.z);
  const place = (road: Road, s: number, site: SiteKind | null): Spot => {
    const p = sampleAt(road.path, s);
    const dir = p.tx * (p.x - from.x) + p.tz * (p.z - from.z) >= 0 ? 1 : -1;
    // Far enough from the junctions to be clear of the queues at their lines.
    const at = Math.min(Math.max(s, 45), Math.max(45, road.path.length - 45));
    return { ...onRoad(road, at, dir, PROFILES[road.cls].pullOver - 1.3), site };
  };
  // By road, not as the crow flies: from a divided road the next street can be a long way round.
  const drive = (spot: Spot) => routeTo(from, spot)?.length ?? Infinity;
  const any = (spots: readonly Spot[]) => spots[Math.floor(random() * spots.length)];
  const sites = t.sites.filter((site) => kinds.includes(site.kind)).flatMap((site) => {
    const hit = nearestRoad(site.x, site.z, 80);
    const road = hit && t.roads[hit.road]!;
    return hit && road && road.cls !== 'highway' && road.path.length > 110 && away(site.x, site.z) > NEAR && away(site.x, site.z) < FAR
      ? [place(road, hit.s, site.kind)] : [];
  });
  const outside = any(sites.filter((spot) => drive(spot) < DRIVE));
  if (outside) return outside;
  const streets = t.roads.filter((road) => road.cls === 'arterial' && road.path.length > 160)
    .map((road) => place(road, road.path.length * (0.35 + random() * 0.3), null))
    .filter((spot) => away(spot.x, spot.z) > NEAR);
  const close = any(streets.filter((spot) => away(spot.x, spot.z) < FAR && drive(spot) < DRIVE));
  return close ?? streets.map((spot) => ({ spot, metres: drive(spot) })).reduce((a, b) => (b.metres < a.metres ? b : a)).spot;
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
