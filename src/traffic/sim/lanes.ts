/**
 * Which lane a driver is in or heading for, on a road that widens to three
 * lanes each way and narrows again.
 *
 * Lanes count out from the middle: 0 beside the centre line, 2 by the verge.
 * Extra lanes open and close on the outside, so a driver in a closing lane
 * moves in. Otherwise drivers move out to let faster traffic by, and move in to
 * pass something slow, but only into a gap that nobody behind has to brake
 * harder than GAP_BRAKE for (the rule of thumb of the MOBIL lane-change model).
 */
import { laneCentre, laneCount } from '../../world/lanes';
import { specOf } from '../specs';
import { halfLength, halfWidth, type Player, type Vehicle } from './state';

export type Lane = 0 | 1 | 2;

/** Hardest braking a lane change may ask of anyone, m/s²; more as a closing lane runs out. */
export const GAP_BRAKE = 3;
const LAST_DITCH_BRAKE = 5;
/** A closing lane is left this far before it starts to narrow. */
export const MERGE_AHEAD = 150;
/** A lane is only moved into if it stays open at least this far ahead. */
const OPEN_FOR = 260;
/** Seconds after one lane change before a driver thinks about another. */
const SETTLE = 5;
/** Gain in acceleration a driver wants before changing lanes, m/s². */
const WORTH_IT = 0.45;
/** Keeping right: moving out needs a little less reason than moving in. */
const KEEP_RIGHT = 0.35;
/** Bumper gap counted as touching. */
const MIN_GAP = 3;
const LOOK = 160;

/** Lateral offset of the middle of `lane` for traffic going `dir`. */
export const laneU = (lane: Lane, dir: 1 | -1): number => dir * laneCentre(lane);

/** The lane whose middle is nearest `u` for traffic going `dir`. */
export function nearestLane(u: number, dir: 1 | -1): Lane {
  const across = u * dir;
  return across < laneCentre(0) + 1.75 ? 0 : across < laneCentre(1) + 1.75 ? 1 : 2;
}

/** Whether lane `lane` is there, full width or nearly, at `s`. */
const exists = (s: number, lane: Lane, share = 0.92): boolean => laneCount(s) > lane + share;

/**
 * Distance travelling `dir` from `s` until `lane` has started to close (or,
 * with a smaller `share`, closed that far), up to `range`; Infinity if it stays.
 */
export function laneLeft(s: number, dir: 1 | -1, lane: Lane, range = 400, share = 0.92): number {
  if (lane === 0) return Infinity;
  for (let d = 0; d <= range; d += 8) if (!exists(s + dir * d, lane, share)) return d;
  return Infinity;
}

/** Vehicles, and the player, in a lane ahead and behind: nearest bumper gaps and their speeds. */
interface Neighbours {
  readonly aheadGap: number;
  readonly aheadSpeed: number;
  readonly behind: { readonly gap: number; readonly v: number; readonly accel: number } | null;
}

/** Whether something at `u`, `width` wide, or heading for `lane`, takes room in `lane`. */
const inLane = (u: number, width: number, target: Lane | null, lane: Lane, dir: 1 | -1): boolean =>
  target === lane || Math.abs(u - laneU(lane, dir)) < width + 1.2;

function neighbours(car: Vehicle, lane: Lane, others: readonly Vehicle[], player: Player | null): Neighbours {
  let aheadGap = Infinity;
  let aheadSpeed = 0;
  let behind: Neighbours['behind'] = null;
  const consider = (s: number, length: number, v: number, accel: number): void => {
    const along = (s - car.s) * car.dir;
    if (Math.abs(along) > LOOK) return;
    if (along >= 0) {
      const gap = along - length - halfLength(car);
      if (gap < aheadGap) [aheadGap, aheadSpeed] = [gap, v];
    } else {
      const gap = -along - length - halfLength(car);
      if (!behind || gap < behind.gap) behind = { gap, v, accel };
    }
  };
  for (const other of others) {
    if (other.id === car.id || other.dir !== car.dir) continue;
    if (!inLane(other.u, halfWidth(other), other.lane, lane, car.dir)) continue;
    consider(other.s, halfLength(other), other.v, specOf(other.kind).accel);
  }
  if (player && inLane(player.u, player.halfWidth, null, lane, car.dir)) {
    // The player is never asked to brake: treat them as a careful driver of a quick car.
    consider(player.s, player.halfLength, player.vs * car.dir, 4);
  }
  return { aheadGap, aheadSpeed, behind };
}

/** Acceleration the Intelligent Driver Model gives at speed `v` behind a gap. */
function follow(v: number, wanted: number, gap: number, leaderSpeed: number, accel: number): number {
  const free = 1 - (Math.max(0, v) / Math.max(wanted, 0.1)) ** 4;
  if (!Number.isFinite(gap)) return accel * free;
  const desired = MIN_GAP + Math.max(0, v * 1.35 + (v * (v - leaderSpeed)) / (2 * Math.sqrt(accel * GAP_BRAKE)));
  return accel * (free - (desired / Math.max(gap, 0.5)) ** 2);
}

/** Whether a move into `lane` is safe: nobody behind brakes harder than `brake`, nor this driver. */
function safe(car: Vehicle, wanted: number, lane: Lane, others: readonly Vehicle[], player: Player | null, brake: number): boolean {
  const n = neighbours(car, lane, others, player);
  if (n.aheadGap < 2 || (n.behind && n.behind.gap < 2)) return false;
  if (follow(car.v, wanted, n.aheadGap, n.aheadSpeed, specOf(car.kind).accel) < -brake) return false;
  if (!n.behind) return true;
  return follow(n.behind.v, Math.max(n.behind.v, 1), n.behind.gap, car.v, n.behind.accel) >= -brake;
}

/** How much better off a driver would be in `lane`, in m/s² of acceleration. */
function advantage(car: Vehicle, wanted: number, lane: Lane, others: readonly Vehicle[], player: Player | null): number {
  const accel = specOf(car.kind).accel;
  const here = neighbours(car, car.lane, others, player);
  const there = neighbours(car, lane, others, player);
  return follow(car.v, wanted, there.aheadGap, there.aheadSpeed, accel)
    - follow(car.v, wanted, here.aheadGap, here.aheadSpeed, accel);
}

/**
 * The lane this driver should be in now: its own, or one either side. `wanted`
 * is the speed it would like here; `tailed` is true while a faster player sits
 * behind, which makes moving out more attractive.
 */
export function chooseLane(
  car: Vehicle, others: readonly Vehicle[], player: Player | null, wanted: number, tailed = false, settle = SETTLE,
): Lane {
  const here = car.lane;
  const left = laneLeft(car.s, car.dir, here, MERGE_AHEAD + 160);
  if (here > 0 && left <= MERGE_AHEAD + 160) {
    // Leaving a closing lane: braver as it runs out, and in the end it signals
    // and waits: traffic in the lane it wants makes room, and it only moves
    // across once nobody is alongside.
    const inward = (here - 1) as Lane;
    if (left < MERGE_AHEAD * 0.5) return inward;
    const brake = left < MERGE_AHEAD ? LAST_DITCH_BRAKE : GAP_BRAKE;
    return left < MERGE_AHEAD + 60 && safe(car, wanted, inward, others, player, brake) ? inward : here;
  }
  const settled = Math.abs(car.u - laneU(here, car.dir)) < 0.4;
  if (!settled || car.since < settle || car.stun > 0 || car.v < 4) return here;
  const outward = (here + 1) as Lane;
  if (here < 2 && laneLeft(car.s, car.dir, outward, OPEN_FOR) > OPEN_FOR && exists(car.s, outward)) {
    const gain = advantage(car, wanted, outward, others, player) + KEEP_RIGHT + (tailed ? 1 : 0);
    if (gain > WORTH_IT && safe(car, wanted, outward, others, player, GAP_BRAKE)) return outward;
  }
  if (here > 0) {
    const inward = (here - 1) as Lane;
    if (advantage(car, wanted, inward, others, player) - KEEP_RIGHT > WORTH_IT
      && safe(car, wanted, inward, others, player, GAP_BRAKE)) return inward;
  }
  return here;
}

/**
 * Fastest a driver stuck in a closing lane may go and still stop before it
 * narrows too far; Infinity if its lane is not closing.
 */
export function mergeLimit(car: Vehicle): number {
  const lane = nearestLane(car.u, car.dir);
  // Out on the shoulder of a road without that lane is no lane at all.
  if (lane === 0 || laneCount(car.s) < lane + 0.3) return Infinity;
  // Stop short of where the lane is half gone.
  const left = laneLeft(car.s, car.dir, lane, MERGE_AHEAD + 160, 0.55);
  if (!Number.isFinite(left)) return Infinity;
  return Math.sqrt(2 * 2.5 * Math.max(0, left - 6));
}

/** A lane open at `s` for some way either side, picked with `roll` in [0, 1), for new traffic. */
export function laneForNew(s: number, dir: 1 | -1, roll: number): Lane {
  const lanes: Lane[] = [0];
  for (const lane of [1, 2] as const) {
    if (exists(s, lane) && laneLeft(s, dir, lane, OPEN_FOR) > OPEN_FOR && laneLeft(s, -dir as 1 | -1, lane, 60) > 60) {
      lanes.push(lane);
    }
  }
  return lanes[Math.min(lanes.length - 1, Math.floor(roll * lanes.length))]!;
}
