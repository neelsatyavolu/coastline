/**
 * Where the self-driving car should be across the road to get past slower
 * traffic. It moves between its own direction's lanes into gaps nobody has to
 * brake for, and, where its style allows, passes in the oncoming lane when the
 * next oncoming vehicle is far enough off, giving the pass up if that changes.
 */
import type { DriveStyle } from '../../car/driveStyle';
import { surfaceGrip } from '../../world/conditions/grip';
import { laneCount } from '../../world/lanes';
import { roadCurvature } from '../../world/road';
import { laneLeft, laneU, type Lane } from './lanes';
import { halfLength, halfWidth, pulledOver, type Player, type Vehicle } from './state';

/** Seconds in a lane before thinking about another, and after a pass given up before trying again. */
const DWELL = 2.2;
const COOLDOWN = 7;
/** With no oncoming vehicle in sight, one is assumed this far off at this speed. */
const UNSEEN = 800;
const UNSEEN_SPEED = 33;
/** Seconds the move across the centre line takes. */
/** The lane beside the centre line, where the car drives when nothing is in its way. */
const HOME: Lane = 0;

export interface PassPlan {
  /** Offset across the road to hold. */
  readonly u: number;
  /** Speed to keep under, to drop back from a pass given up. */
  readonly limit?: number;
}

export interface Overtaker {
  /** Once a physics step; null while the car should keep its own lane. */
  plan(me: Player, vehicles: readonly Vehicle[], style: DriveStyle, dt: number): PassPlan | null;
  /** True from the step a pass begins until the next call: for the cameras. */
  readonly began: -1 | 0 | 1;
  /** Forget any pass; `from` is the lane the car is in now, the inner one unless given. */
  reset(from?: Lane): void;
}

/** Whether `other` has pulled over to wave the car past and is staying there, not on its way back. */
const aside = (other: Vehicle): boolean =>
  pulledOver(other) && (other.u - laneU(other.lane, other.dir)) * other.dir > 1 && other.vu * other.dir > -0.15;

/** Whether `other` takes room in the lane centred on `u`, or is moving into it. */
const takes = (other: Vehicle, u: number): boolean =>
  Math.abs(other.u - u) < halfWidth(other) + 1.2
  // One that has pulled over to wave the car past stays on the verge.
  || (!aside(other) && Math.abs(laneU(other.lane, other.dir) - u) < 0.2);

/**
 * Whether `other` is in the lane centred on `u` or already on its way across
 * into it: something to slow for, where one only signalling is not.
 */
export const inPath = (other: Vehicle, u: number): boolean => {
  if (Math.abs(other.u - u) < halfWidth(other) + 1.2) return true;
  const target = laneU(other.lane, other.dir);
  return !aside(other) && Math.abs(target - u) < 0.2 && (target - other.u) * other.vu > 0 && Math.abs(other.vu) > 0.25;
};

/** Room left beside a vehicle that has pulled over, and to one coming the other way meanwhile, metres. */
const BERTH = 0.9;
const ONCOMING_BERTH = 1.2;
/** Extra room beside it for each m/s faster the car goes by, metres. */
const BERTH_PER_MS = 0.035;
/** How far over the centre line it may go round one that has pulled over, as an offset. */
const OVER_THE_LINE = -1;

/** Braking the car can count on when deciding whether it can still stay behind, m/s². */
const COMMIT_BRAKING = 5;

/** How far the ends of a long vehicle stand out of its lane in a bend, metres. */
const swing = (other: Vehicle): number => (halfLength(other) ** 2 * Math.abs(roadCurvature(other.s))) / 2;

/**
 * Where the car should be to get by a vehicle that has pulled over for it:
 * wide ones still stand a little in the lane, so it moves towards the centre
 * line, and over it with nothing coming. With something coming there may not
 * be room for both, and it waits behind. Null if nothing has pulled over near.
 */
function squeeze(me: Player, cars: readonly Vehicle[], style: DriveStyle): PassPlan | null {
  const home = laneU(HOME, 1);
  let u = home;
  /** The nearest pulled-over vehicle still wholly ahead. */
  let waiting: { gap: number; v: number } | null = null;
  let found = false;
  for (const other of cars) {
    const ahead = other.s - me.s;
    const reach = halfLength(other) + me.halfLength;
    if (other.dir < 0 || !aside(other) || other.u < home) continue;
    if (ahead > 70 || ahead < -reach - 2) continue;
    found = true;
    // Going by much faster, it gives more room: the line through a bend wanders at speed.
    const margin = BERTH * (style.berth ?? 1) + Math.max(0, me.vs - other.v) * BERTH_PER_MS;
    u = Math.min(u, other.u - halfWidth(other) - me.halfWidth - margin - swing(other));
    const gap = ahead - reach;
    if (gap > 0 && (!waiting || gap < waiting.gap)) waiting = { gap, v: other.v };
  }
  if (!found) return null;
  u = Math.max(OVER_THE_LINE, u);
  // Over the line it must be clear much further up the road than beside it.
  const far = u < me.halfWidth ? 6 : 3;
  let left = -Infinity;
  for (const other of cars) {
    const ahead = other.s - me.s;
    if (other.dir > 0 || ahead < -halfLength(other) - me.halfLength - 2 || ahead > 20 + (Math.max(me.vs, 15) + other.v) * far) continue;
    left = Math.max(left, other.u + halfWidth(other) + me.halfWidth + ONCOMING_BERTH * (style.berth ?? 1) + swing(other));
  }
  // Coming up on it, it goes by at little more than a jog: there is not much room.
  if (left <= u) return waiting && waiting.gap < 25 && Number.isFinite(style.squeeze ?? 7) ? { u, limit: waiting.v + (style.squeeze ?? 7) } : { u };
  // No room for both. Already alongside, or too close to stop behind it: keep as far over as there is.
  const between = Math.min(home, Math.max(u, left));
  const closing = waiting ? Math.max(0, me.vs - waiting.v) : 0;
  if (!waiting || waiting.gap < 4 + (closing * closing) / (2 * COMMIT_BRAKING)) return { u: Math.min(between, (u + home) / 2) };
  // Otherwise hold back until the other has gone by.
  return { u: between, limit: waiting.gap > 8 ? waiting.v + 2 : Math.max(0, waiting.v - 1.5) };
}

/**
 * Speed to hold behind something `gap` metres ahead (bumper to bumper) going
 * `their` m/s the same way (negative: coming at us).
 */
export function speedBehind(gap: number, their: number, speed: number, style: DriveStyle): number {
  const room = Math.max(0, gap - 6 - speed * (their < -1 ? 1.1 : style.headway));
  const safe = Math.sqrt(Math.max(0, their) ** 2 + 2 * style.trafficBraking * room);
  return gap < 7 ? Math.max(0, Math.min(safe, their - 1.5)) : safe;
}

/** How far ahead the self-driving car minds traffic: further the faster it goes. */
export const lookRange = (speed: number): number => Math.max(160, speed * 4.5);

/** The speed the lane centred on `u` allows, up to the style's cruise. */
function laneSpeed(u: number, me: Player, cars: readonly Vehicle[], style: DriveStyle): number {
  let best = style.cruise;
  const range = lookRange(me.vs);
  for (const other of cars) {
    const ahead = other.s - me.s;
    if (ahead <= 0 || ahead > range || !takes(other, u)) continue;
    best = Math.min(best, speedBehind(ahead - halfLength(other) - me.halfLength, other.v * other.dir, me.vs, style));
  }
  return best;
}

/** Room a vehicle is left in front of it when the car pulls in ahead, metres. */
const cutIn = (other: Vehicle, style: DriveStyle): number => 4 + Math.max(0, other.v) * 0.12 * style.gapTime;

/**
 * Whether the lane centred on `u` can be moved into now without anyone braking
 * hard; `urgent`, at the end of a lane that is closing, settles for firm braking.
 */
function clear(u: number, me: Player, cars: readonly Vehicle[], style: DriveStyle, urgent = false): boolean {
  for (const other of cars) {
    const along = other.s - me.s;
    const reach = halfLength(other) + me.halfLength;
    // Something alongside that is drifting this way from the next lane.
    const drifting = Math.abs(along) < reach + 3 && Math.abs(other.u - u) < halfWidth(other) + 2.6
      && other.vu * Math.sign(u - other.u) > 0.2;
    if (drifting) return false;
    if (!takes(other, u)) continue;
    if (Math.abs(along) < reach + 3) return false;
    const their = other.v * other.dir;
    if (along < 0) {
      // Behind: it must not be closing into us, nor be cut up.
      if (other.dir < 0) continue;
      const closing = Math.max(0, their - me.vs);
      const room = urgent ? closing + (closing * closing) / 10 : closing * style.gapTime + (closing * closing) / 6;
      if (-along - reach < cutIn(other, style) + room) return false;
    } else {
      const closing = Math.max(0, me.vs - their);
      if (other.dir < 0) {
        if (along - reach < 3 + closing * Math.min(4, style.gapTime * 2)) return false;
        continue;
      }
      // Room to react, then to brake down to its speed.
      if (along - reach < 3 + closing * style.gapTime * 0.6 + (closing * closing) / (2 * style.trafficBraking)) return false;
    }
  }
  return true;
}

/** Whether own-direction lane `lane` is there and stays open far enough to be worth using. */
function open(lane: Lane, me: Player, style: DriveStyle, share = 1): boolean {
  if (lane === 0) return true;
  const need = (250 + Math.max(0, me.vs) * 8) * share * Math.min(1, 0.4 + style.gapTime * 0.3);
  return laneCount(me.s) > lane + 0.92 && laneLeft(me.s, 1, lane, need) > need;
}

/** Fastest the road's bends allow over the next `distance` metres. */
function bendCap(s: number, distance: number, style: DriveStyle): number {
  let bend = 0.0004;
  for (let d = 0; d <= distance; d += 20) bend = Math.max(bend, Math.abs(roadCurvature(s + d)));
  return Math.sqrt((6.5 * style.cornering * surfaceGrip.value) / bend);
}

/** Seconds to gain `distance` metres on something going `their`, from `speed`, speeding up to `top`. */
export function passTime(distance: number, speed: number, their: number, top: number, accel: number): number {
  if (top - their < 0.5) return Infinity;
  const start = Math.min(speed, top);
  const rel = start - their;
  const t1 = (top - start) / accel;
  const d1 = rel * t1 + (accel * t1 * t1) / 2;
  if (d1 >= distance) return (-rel + Math.sqrt(Math.max(0, rel * rel + 2 * accel * distance))) / accel;
  return t1 + (distance - d1) / (top - their);
}

/** Seconds until the nearest oncoming vehicle in (or, if `wide`, near) the lane at `u` is met at `speed`. */
function oncomingIn(u: number, me: Player, cars: readonly Vehicle[], speed: number, wide: boolean): number {
  let soonest = UNSEEN / (speed + UNSEEN_SPEED);
  for (const other of cars) {
    const ahead = other.s - me.s;
    if (other.dir > 0 || ahead <= 0) continue;
    if (!(takes(other, u) || (wide && Math.abs(other.u - u) < 5.4))) continue;
    const gap = Math.max(0, ahead - halfLength(other) - me.halfLength);
    soonest = Math.min(soonest, gap / Math.max(1, speed + other.v));
  }
  return soonest;
}

/** Where the car sits while it waits to drop back in from a pass it gave up, just across the line. */
const ABORT_LINE = -0.9;

export function createOvertaker(): Overtaker {
  /** The own-direction lane being held, or 'oncoming' during a pass across the line. */
  let lane: Lane | 'oncoming' = HOME;
  let since = 99;
  let cooldown = 0;
  /** The vehicles the pass across the line set out to get by. */
  let passing: readonly number[] = [];
  let began: -1 | 0 | 1 = 0;
  /** The pass across the line has been given up: it is falling back to pull in. */
  let aborting = false;

  const move = (next: Lane | 'oncoming'): void => {
    // Towards the sea is to the right of the car.
    const from = lane === 'oncoming' ? -1 : lane;
    const to = next === 'oncoming' ? -1 : next;
    lane = next;
    aborting = false;
    since = 0;
    began = to > from ? 1 : -1;
  };

  /** The queue to pass across the line and how long it takes, or null if it cannot be done now. */
  const acrossLine = (me: Player, cars: readonly Vehicle[], style: DriveStyle): readonly number[] | null => {
    const rule = style.oncoming;
    const home = laneU(HOME, 1);
    const across = laneU(HOME, -1);
    if (!rule || cooldown > 0 || Math.abs(me.u - home) > 0.7) return null;
    const queue = cars
      .filter((c) => c.s > me.s && c.dir > 0 && takes(c, home))
      .sort((a, b) => a.s - b.s);
    const leader = queue[0];
    if (!leader) return null;
    const gap = leader.s - me.s - halfLength(leader) - me.halfLength;
    // Close enough to go, counting the ground still being made up on it.
    if (gap > 14 + me.vs * 1.6 + Math.max(0, me.vs - leader.v) * 2 || leader.v > style.cruise - style.worth) return null;
    // The first gap in the queue big enough to pull back into.
    let last = 0;
    for (;; last++) {
      const next = queue[last + 1];
      const front = queue[last]!;
      // Arriving faster than the one in front of the gap, it has to brake inside it.
      const closing = next ? Math.max(0, me.vs + 5 - next.v) : 0;
      const slot = 2 * me.halfLength + cutIn(front, style) + 8 + me.vs * 0.3 + (closing * closing) / (2 * style.trafficBraking);
      if (!next || next.s - halfLength(next) - front.s - halfLength(front) >= slot) break;
      if (last + 1 >= rule.cars) return null;
    }
    const end = queue[last]!;
    const their = Math.max(...queue.slice(0, last + 1).map((c) => c.v));
    const distance = end.s + halfLength(end) + cutIn(end, style) + me.halfLength - me.s;
    const top = Math.min(style.cruise, bendCap(me.s, distance + their * 6, style));
    if (top - their < 3) return null;
    const time = rule.swing + passTime(distance, me.vs, their, top, rule.accel);
    // What comes the other way is met at the speed the pass is driven at, not its top speed.
    const pace = Math.min(top, (me.vs * rule.swing + distance + their * (time - rule.swing)) / time);
    if (oncomingIn(across, me, cars, pace, true) < time * rule.margin + rule.spare) return null;
    if (!clear(across, me, cars, style)) return null;
    return queue.slice(0, last + 1).map((c) => c.id);
  };

  const inOwnLanes = (me: Player, cars: readonly Vehicle[], style: DriveStyle, k: Lane): PassPlan | null => {
    const here = laneSpeed(laneU(k, 1), me, cars, style);
    const inward = k > 0 ? ((k - 1) as Lane) : null;
    const outward = k < 2 && open((k + 1) as Lane, me, style) ? ((k + 1) as Lane) : null;
    // A lane that is running out is left for the one inside it.
    if (inward !== null && !open(k, me, style, 0.6)) {
      const inner = laneU(inward, 1);
      if (clear(inner, me, cars, style, me.vs < 6)) move(inward);
      else {
        // Not yet: drop in behind whatever is alongside, and stop short of the end if it comes to that.
        const left = laneLeft(me.s, 1, k, 400, 0.55);
        let beside = Infinity;
        for (const other of cars) {
          const along = other.s - me.s;
          if (other.dir < 0 || !takes(other, inner) || along > 50) continue;
          if (along > -(halfLength(other) + me.halfLength + 3)) beside = Math.min(beside, other.v);
        }
        return { u: laneU(k, 1), limit: Math.min(Math.sqrt(2 * 2.5 * Math.max(0, left - 20)), Math.max(4, beside - 3)) };
      }
    } else if (since >= DWELL * Math.min(1, style.gapTime / 2)) {
      const free = here >= style.cruise - 0.5;
      if (free || !style.passes) {
        // Back towards its own lane once that is as free.
        if (inward !== null && laneSpeed(laneU(inward, 1), me, cars, style) >= here - 0.5
          && clear(laneU(inward, 1), me, cars, style)) move(inward);
      } else {
        let best: Lane | null = null;
        let gain = style.worth;
        for (const option of [inward, outward]) {
          if (option === null) continue;
          const better = laneSpeed(laneU(option, 1), me, cars, style) - here;
          if (better > gain && clear(laneU(option, 1), me, cars, style)) [best, gain] = [option, better];
        }
        if (best !== null) move(best);
        else if (k === HOME) {
          const queue = acrossLine(me, cars, style);
          if (queue) {
            passing = queue;
            move('oncoming');
          }
        }
      }
    }
    if (lane === 'oncoming') return { u: laneU(HOME, -1) };
    return lane === HOME ? null : { u: laneU(lane, 1) };
  };

  const acrossTheLine = (me: Player, cars: readonly Vehicle[], style: DriveStyle): PassPlan | null => {
    const home = laneU(HOME, 1);
    const across = laneU(HOME, -1);
    const left = cars.filter((c) => passing.includes(c.id) && c.s + halfLength(c) > me.s - me.halfLength);
    const free = clear(home, me, cars, style);
    if (left.length === 0 && free) {
      move(HOME);
      began = 0;
      return null;
    }
    // Still worth it? The time left to get by, against the vehicle coming.
    const their = Math.max(0, ...left.map((c) => c.v));
    const end = left.reduce<Vehicle | null>((far, c) => (!far || c.s > far.s ? c : far), null);
    const distance = end ? end.s + halfLength(end) + cutIn(end, style) + me.halfLength - me.s : 0;
    const top = Math.min(style.cruise, bendCap(me.s, distance + their * 6, style));
    const time = end ? passTime(distance, me.vs, their, top, style.oncoming?.accel ?? 4) : 0;
    const meets = oncomingIn(across, me, cars, Math.max(me.vs, 1), false);
    aborting ||= meets < time * 1.08 + Math.min(1, style.oncoming?.spare ?? 1) || (left.length === 0 && meets < 4);
    if (aborting) {
      cooldown = COOLDOWN;
      if (free) {
        move(HOME);
        began = 0;
        return null;
      }
      // Alongside something, or coming up on it: fall back behind it, then pull in.
      const beside = cars
        .filter((c) => c.dir > 0 && takes(c, home) && c.s + halfLength(c) > me.s - me.halfLength - 6
          && c.s - halfLength(c) < me.s + me.halfLength + 6 + me.vs)
        .reduce((slowest, c) => Math.min(slowest, c.v), Infinity);
      // Meanwhile it keeps in towards the line, and stops for anything coming that has not got by.
      const line = ABORT_LINE;
      const facing = cars.some((c) => c.dir < 0 && c.s > me.s && takes(c, line)
        && c.s - me.s - halfLength(c) - me.halfLength < 8 + (Math.max(0, me.vs) + c.v) * 1.5);
      return { u: line, limit: facing ? 0 : Math.max(0, (Number.isFinite(beside) ? beside : me.vs) - 7) };
    }
    return { u: across };
  };

  return {
    get began() { return began; },
    plan(me, vehicles, style, dt) {
      began = 0;
      since += dt;
      cooldown = Math.max(0, cooldown - dt);
      if (lane === 'oncoming') return acrossTheLine(me, vehicles, style);
      const plan = inOwnLanes(me, vehicles, style, lane);
      if (plan || lane !== HOME) return plan;
      return squeeze(me, vehicles, style);
    },
    reset(from = HOME) {
      lane = from;
      since = 99;
      cooldown = 0;
      passing = [];
      began = 0;
      aborting = false;
    },
  };
}
