/** Where a site's model stands and which way it faces. Pure functions. */
import { smoothstep } from '../../core/math';
import { hash } from '../../core/noise';
import { sceneX } from '../lanes';
import { roadHeading } from '../road';
import type { Site } from '../sites';
import { cutHeight, siteGround } from '../terrain';

export type ModelName =
  | 'houseCedar' | 'houseCottage' | 'houseModern' | 'lighthouse' | 'ranch' | 'chapel' | 'vista' | 'camp';

const HOUSES = ['houseCedar', 'houseCottage', 'houseModern'] as const;

export function modelFor(site: Site): ModelName {
  if (site.kind !== 'house') return site.kind;
  return HOUSES[Math.floor(hash(site.id, 911) * HOUSES.length)]!;
}

export interface Stance {
  readonly x: number;
  readonly y: number;
  /** World z; chunk-local z is this plus the chunk's start distance. */
  readonly z: number;
  readonly yaw: number;
}

/**
 * Models face +Z. Houses turn that face to the sea; everything else turns it to
 * the road.
 */
export function stanceOf(site: Site): Stance {
  const facesSea = site.kind === 'house';
  const quarter = facesSea || site.u < 0 ? Math.PI / 2 : -Math.PI / 2;
  return { x: sceneX(site.s, site.u), y: siteGround(site), z: -site.s, yaw: quarter - roadHeading(site.s) };
}

/** World position of a point given in a model's own frame. */
export function toWorld(stance: Stance, local: readonly [number, number, number]): [number, number, number] {
  const c = Math.cos(stance.yaw);
  const s = Math.sin(stance.yaw);
  return [stance.x + local[0] * c + local[2] * s, stance.y + local[1], stance.z - local[0] * s + local[2] * c];
}

export interface Driveway {
  /** Distance and offset where it leaves the road's verge. */
  readonly mouth: { readonly s: number; readonly u: number };
  readonly end: { readonly s: number; readonly u: number };
}

const DRIVEN = new Set(['house', 'ranch', 'camp', 'chapel']);

/** Metres along the road from `(s, u)` to a track's centre line; infinite beside its ends. */
export function trackDistance(track: Driveway, s: number, u: number): number {
  const t = (u - track.mouth.u) / (track.end.u - track.mouth.u);
  if (t < -0.05 || t > 1) return Infinity;
  const middle = track.mouth.s + (track.end.s - track.mouth.s) * smoothstep(0, 1, t);
  return Math.abs(s - middle);
}

/** The gravel track from behind the barrier to a site, where the ground allows one. */
export function drivewayFor(site: Site): Driveway | null {
  if (!DRIVEN.has(site.kind) || cutHeight(site.s) > 2.5 || cutHeight(site.s + 14) > 2.5) return null;
  const side = Math.sign(site.u);
  const mouthU = side > 0 ? 7.7 : -8.4;
  // A ranch track runs in under its gateway, which stands 8 m back along the road.
  const ranch = site.kind === 'ranch';
  const endU = site.u - side * (ranch ? 13 : site.radius * 0.55);
  const endS = site.s + (ranch ? -8 : 2);
  return { mouth: { s: endS + 11, u: mouthU }, end: { s: endS, u: endU } };
}

/** Whether (s, u) lies within `half` metres, measured along the road, of a track's centre line. */
export function onTrack(track: Driveway, s: number, u: number, half: number): boolean {
  return trackDistance(track, s, u) < half;
}
