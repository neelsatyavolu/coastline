/** Keeps the car between the guardrails, scrubbing speed on contact. */
import { clamp, wrapAngle } from '../core/math';
import { barrierLand, barrierSea } from '../world/lanes';
import { roadHeading, toRoadCoords } from '../world/road';
import { cutHeight } from '../world/terrain';
import { bodyAhead, type CarSpec } from './catalog/types';

/** Closing speed above which contact counts as a hit rather than a lean. */
const HIT = 0.4;
/** Speed lost per unit of closing speed, on a hit and while leaning. */
const HIT_FRICTION = 0.42;
const LEAN_FRICTION = 0.1;
/** Angle off the rail, and the speed below which the nose is set to it. */
const AWAY = 0.07;
const CRAWL = 9;
const LEAN_MARGIN = 0.2;

export interface Pose {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly vf: number;
  readonly vr: number;
  readonly yawRate: number;
}

export interface BarrierResult {
  readonly pose: Pose;
  /** Closing speed of a fresh hit, m/s. */
  readonly impact: number;
  /** Speed along the barrier while touching it. */
  readonly scrape: number;
}

/** Inland limit: the rail on open ground, or a little further at a rock cut. */
export const landLimit = (s: number): number => barrierLand(s) - clamp((cutHeight(s) - 2) / 3, 0, 1) * 0.9;

/**
 * A road between two walls, in its own coordinates: distance `s` along it and
 * offset `u` across it, positive to the right of travel. Headings follow the
 * car's: 0 faces -Z and they grow turning right.
 */
export interface Corridor {
  coords(x: number, z: number): { s: number; u: number };
  heading(s: number): number;
  /** Offsets of the walls on the right (+u) and left (-u) at `s`. */
  right(s: number): number;
  left(s: number): number;
}

/** The coast road between its guardrails. */
export const COAST_CORRIDOR: Corridor = {
  coords: toRoadCoords, heading: roadHeading, right: barrierSea, left: landLimit,
};

/** How far the car reaches across the road at `relative` radians to it. */
export const reachAcross = (spec: CarSpec, relative: number): number =>
  spec.halfWidth * Math.abs(Math.cos(relative)) + spec.halfLength * Math.abs(Math.sin(relative));

/** Where the middle of the collision box is, in road terms. */
export const boxCoords = (
  spec: CarSpec, x: number, z: number, heading: number, corridor: Corridor = COAST_CORRIDOR,
): { s: number; u: number } => {
  const ahead = bodyAhead(spec);
  return corridor.coords(x + Math.sin(heading) * ahead, z - Math.cos(heading) * ahead);
};

/** The steering direction (-1 or 1) that would push into a barrier being leant on, else 0. */
export function leaningOn(
  spec: CarSpec, x: number, z: number, heading: number, corridor: Corridor = COAST_CORRIDOR,
): -1 | 0 | 1 {
  const { s, u } = boxCoords(spec, x, z, heading, corridor);
  const relative = wrapAngle(heading - corridor.heading(s));
  const extent = reachAcross(spec, relative);
  const side = u + extent > corridor.right(s) - LEAN_MARGIN ? 1 : u - extent < corridor.left(s) + LEAN_MARGIN ? -1 : 0;
  // Only when running along it: nose-on, either lock may be the way out.
  if (side === 0 || Math.abs(Math.sin(relative)) > 0.5) return 0;
  return Math.abs(relative) > Math.PI / 2 ? (-side as -1 | 1) : side;
}

export function collideWithBarriers(spec: CarSpec, pose: Pose, corridor: Corridor = COAST_CORRIDOR): BarrierResult {
  const { s, u } = boxCoords(spec, pose.x, pose.z, pose.heading, corridor);
  const road = corridor.heading(s);
  const relative = wrapAngle(pose.heading - road);
  const extent = reachAcross(spec, relative);
  const over = u + extent - corridor.right(s);
  const under = corridor.left(s) - (u - extent);
  if (over <= 0 && under <= 0) return { pose, impact: 0, scrape: 0 };

  // `side` points from the road into the barrier being touched.
  const side = over > under ? 1 : -1;
  const depth = Math.max(over, under);
  const normalX = Math.cos(road) * side;
  const normalZ = Math.sin(road) * side;
  const sin = Math.sin(pose.heading);
  const cos = Math.cos(pose.heading);
  const vx = sin * pose.vf + cos * pose.vr;
  const vz = -cos * pose.vf + sin * pose.vr;
  const into = vx * normalX + vz * normalZ;
  const alongX = vx - into * normalX;
  const alongZ = vz - into * normalZ;
  const along = Math.hypot(alongX, alongZ);

  const closing = Math.max(0, into);
  const friction = closing > HIT ? HIT_FRICTION : LEAN_FRICTION;
  const keep = along > 0.01 ? Math.max(0, along - closing * friction) / along : 0;
  const bounce = closing > 0 ? -closing * 0.22 : into;
  const nextX = alongX * keep + normalX * bounce;
  const nextZ = alongZ * keep + normalZ * bounce;

  // Nudge the nose back parallel to the road (either direction of travel).
  const backwards = Math.abs(relative) > Math.PI / 2;
  const target = backwards ? wrapAngle(road + Math.PI) : road;
  // When crawling forwards, point slightly off the rail so the throttle drives clear.
  const slow = pose.vf > -0.5 ? clamp(1 - along / CRAWL, 0, 1) : 0;
  const away = -side * (backwards ? -1 : 1) * AWAY * slow;
  const error = wrapAngle(target + away - pose.heading);
  const reach = Math.min(0.4, 0.03 + closing * 0.035);
  const align = clamp(error * Math.min(1, 0.06 + 0.2 * slow + closing * 0.11), -reach, reach);
  const heading = wrapAngle(pose.heading + align);

  return {
    pose: {
      x: pose.x - normalX * depth,
      z: pose.z - normalZ * depth,
      heading,
      vf: nextX * Math.sin(heading) - nextZ * Math.cos(heading),
      // Tyres bite again quickly, so a glancing hit doesn't become a long slide.
      vr: (nextX * Math.cos(heading) + nextZ * Math.sin(heading)) * (closing > HIT ? 0.4 : 1),
      yawRate: closing > HIT ? pose.yawRate * 0.35 + clamp(error, -0.5, 0.5) * 0.8 : pose.yawRate * 0.9,
    },
    impact: closing > 1.2 ? closing : 0,
    scrape: along > 2 ? along : 0,
  };
}
