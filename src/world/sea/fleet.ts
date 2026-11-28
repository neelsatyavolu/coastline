/** Who is out at sea: boats and buoys as pure functions of place and time. */
import { TAU } from '../../core/math';
import { hash } from '../../core/noise';
import { roadX } from '../road';
import { waterlineX } from './shoreField';

export type VesselKind = 'yacht' | 'trawler' | 'freighter' | 'buoy';

export interface Berth {
  readonly id: number;
  readonly kind: VesselKind;
  /** Centre of the loop it works, or the mooring itself. */
  readonly s: number;
  readonly x: number;
  /** Half-length of the loop along the coast and across it; 0 for buoys. */
  readonly reach: number;
  readonly width: number;
  /** Metres per second. */
  readonly speed: number;
  readonly phase: number;
  readonly scale: number;
}

interface Route {
  readonly kind: VesselKind;
  readonly spacing: number;
  readonly chance: number;
  /** Metres seaward of the road, from and to. */
  readonly offshore: readonly [number, number];
  readonly reach: number;
  readonly speed: number;
  /** How far ahead of and behind the car it is worth drawing. */
  readonly sight: readonly [number, number];
}

export const ROUTES: readonly Route[] = [
  { kind: 'yacht', spacing: 430, chance: 0.72, offshore: [330, 820], reach: 160, speed: 3.2, sight: [4200, 900] },
  { kind: 'trawler', spacing: 1300, chance: 0.65, offshore: [360, 700], reach: 110, speed: 2.4, sight: [3600, 900] },
  { kind: 'freighter', spacing: 3900, chance: 0.85, offshore: [1700, 3300], reach: 900, speed: 6.5, sight: [8000, 2500] },
  // Moored just off the rocks; its place is measured from the waterline.
  { kind: 'buoy', spacing: 520, chance: 0.6, offshore: [55, 135], reach: 0, speed: 0, sight: [1500, 300] },
];

/** The vessel belonging to one cell of a route, if any. */
export function berthAt(route: Route, cell: number): Berth | null {
  const salt = ROUTES.indexOf(route) * 37 + 700;
  if (hash(cell, salt) > route.chance) return null;
  const s = (cell + 0.15 + 0.7 * hash(cell, salt + 1)) * route.spacing;
  const [from, to] = route.offshore;
  const out = from + (to - from) * hash(cell, salt + 2);
  const base = route.kind === 'buoy' ? waterlineX(s) : roadX(s);
  return {
    id: cell * ROUTES.length + ROUTES.indexOf(route),
    kind: route.kind, s, x: base + out,
    reach: route.reach * (0.6 + 0.4 * hash(cell, salt + 3)),
    width: route.reach * 0.16,
    speed: route.speed * (0.75 + 0.5 * hash(cell, salt + 4)),
    phase: hash(cell, salt + 5) * TAU,
    scale: 0.85 + 0.35 * hash(cell, salt + 6),
  };
}

export function berthsNear(carS: number): Berth[] {
  return ROUTES.flatMap((route) => {
    const first = Math.floor((carS - route.sight[1]) / route.spacing);
    const last = Math.floor((carS + route.sight[0]) / route.spacing);
    return Array.from({ length: last - first + 1 }, (_, i) => berthAt(route, first + i)).filter((b) => b !== null);
  });
}

export interface Position {
  readonly s: number;
  readonly x: number;
  /** Direction of travel as (x, z) in world space. */
  readonly dx: number;
  readonly dz: number;
}

/** Boats work long ovals, so they never jump and never run aground. */
export function positionAt(berth: Berth, time: number): Position {
  if (berth.reach === 0) return { s: berth.s, x: berth.x, dx: 0, dz: -1 };
  const angle = berth.phase + (time * berth.speed) / berth.reach;
  const vs = Math.cos(angle) * berth.reach;
  const vx = -Math.sin(angle) * berth.width;
  const length = Math.hypot(vs, vx) || 1;
  return {
    s: berth.s + Math.sin(angle) * berth.reach,
    x: berth.x + Math.cos(angle) * berth.width,
    dx: vx / length,
    dz: -vs / length,
  };
}
