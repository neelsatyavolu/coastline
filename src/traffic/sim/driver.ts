/** How one driver moves: car following, bends, keeping to the lane and recovery. */
import { landLimit } from '../../car/barriers';
import { clamp, damp, wrapAngle } from '../../core/math';
import { hash } from '../../core/noise';
import { bendLimit } from '../../world/bendSpeed';
import { barrierSea, laneCount } from '../../world/lanes';
import { roadCurvature } from '../../world/road';
import { specOf } from '../specs';
import { chooseLane, laneU, mergeLimit } from './lanes';
import {
  halfLength, halfWidth, PATIENCE, perMetre, pulledOver, reachAcross, reachAlong, type Player, type Vehicle,
} from './state';

const MIN_GAP = 3;
/** Extra room left behind the player, where the chase camera rides. */
const PLAYER_BERTH = 8;
const HEADWAY = 1.35;
export const COMFORT_BRAKE = 3;
/** Braking per m/s over the speed a driver wants, 1/s. */
const OVER_SPEED = 3;
/** Share of its usual cornering a driver accepts in a sharp bend. */
const SHARP_SHARE = 0.5;
/** Sideways acceleration nobody exceeds there, m/s²: about 1.2 times the advisory sign. */
const SHARP_MOST = 2.5;
export const HARD_BRAKE = 9;
/** Where on the shoulder a driver waits, and how slowly, while being passed. */
const TURNOUT = 2.55;
const TURNOUT_SPEED = 11;
/** Drivers who cruise faster than this are never in the way for long. */
const SLOW = 27;
/** A driver this far towards the middle, or beyond it, has been put out of lane. */
const STRAY = 1.4;
/** Sideways speed of a driver shuffling home from a standstill, m/s. */
const SHUFFLE = 1.2;
/** Braking of a knocked vehicle, on its own and while the player shoves it, m/s². */
const STUN_BRAKE = 5.5;
const SHOVED_BRAKE = 1.5;
/** Fastest that overlapping vehicles are eased apart, metres per step. */
const EASE = 0.05;

/** How far up the road from a fleeing car drivers notice the sirens behind it: the most
 * alert at SIREN_FAR, the least at SIREN_NEAR, m. */
const SIREN_NEAR = 110;
const SIREN_FAR = 280;
/** Share of its pace a driver keeps while getting over for sirens. */
const SIREN_PACE = 0.8;
/** Seconds a driver who has heard the sirens waits before moving over again. */
const SIREN_SETTLE = 0.6;

/**
 * Whether this driver has heard a chase and is getting out of its way: from when the
 * fleeing car comes within earshot up the road until the cruiser after it has gone by.
 */
export function hearsChase(car: Vehicle, chase: Player | null, cop: Player | null): boolean {
  if (!chase || car.stun > 0 || chase.vs < 8) return false;
  const reach = SIREN_NEAR + (SIREN_FAR - SIREN_NEAR) * hash(car.id, 7);
  const fromChase = car.s - chase.s;
  if (fromChase > reach) return false;
  if (fromChase > -halfLength(car) - chase.halfLength - 4) return true;
  // Passed by the suspect: stay over until the cruiser has gone by too.
  const fromCop = cop ? car.s - cop.s : -Infinity;
  return fromCop > -14 && fromCop < 400;
}

/** Seconds off that a driver minds a faster car coming up beside, and how far to that side it must be, metres. */
const MIRROR = 2.5;
const MIRROR_SIDE = 0.7;

export interface Leader {
  /** Bumper-to-bumper distance, metres. */
  readonly gap: number;
  /** Its speed in the follower's direction of travel; negative if head-on. */
  readonly speed: number;
  readonly isPlayer: boolean;
  /** It is the car the police are chasing. */
  readonly isChase?: boolean;
}

/** The Intelligent Driver Model. `gap` is infinite on an open road. */
export function idm(v: number, wanted: number, gap: number, leaderSpeed: number, accel: number): number {
  const free = 1 - Math.pow(Math.max(0, v) / Math.max(wanted, 0.1), 4);
  let interaction = 0;
  if (Number.isFinite(gap)) {
    const desired = MIN_GAP + Math.max(0, v * HEADWAY + (v * (v - leaderSpeed)) / (2 * Math.sqrt(accel * COMFORT_BRAKE)));
    interaction = (desired / Math.max(gap, 0.5)) ** 2;
  }
  return clamp(accel * (free - interaction), -HARD_BRAKE, accel);
}

/** The speed a driver wants at `s`, here if not told: their cruise, less for bends coming up. */
export function bendSpeed(car: Vehicle, s = car.s, curvature = roadCurvature): number {
  const { cornering } = specOf(car.kind);
  let limit = car.cruise;
  for (let ahead = 8; ahead <= 92; ahead += 28) {
    const bend = Math.abs(curvature(s + car.dir * ahead));
    limit = Math.min(limit, Math.sqrt(cornering / Math.max(bend, 0.0004) + ahead * 3.5));
  }
  // Sharp bends are slowed for from further off, at a comfortable rate and well
  // inside what the vehicle could do, near the advisory speed on the signs.
  return Math.min(limit, bendLimit(s, car.dir, Math.min(cornering * SHARP_SHARE, SHARP_MOST), COMFORT_BRAKE));
}

/** The nearest thing ahead that shares this driver's strip of road. */
export function leaderOf(car: Vehicle, others: readonly Vehicle[], player: Player | null, chase: Player | null = null): Leader | null {
  let best: Leader | null = null;
  const consider = (s: number, u: number, length: number, width: number, vs: number, isPlayer: boolean, isChase = false): void => {
    const ahead = (s - car.s) * car.dir;
    if (ahead <= 0 || ahead > 220) return;
    const margin = isPlayer ? 0.55 : 0.25;
    if (Math.abs(u - car.u) > width + halfWidth(car) + margin) return;
    const bumpers = ahead - length - halfLength(car);
    const gap = isPlayer ? bumpers - PLAYER_BERTH : bumpers;
    if (best === null || gap < best.gap) best = { gap, speed: vs * car.dir, isPlayer, isChase };
  };
  for (const other of others) {
    if (other.id === car.id) continue;
    // Someone signalling to come into this lane is let in.
    const joining = other.dir === car.dir && other.lane === car.lane && other.stun === 0 && !pulledOver(other);
    consider(other.s, joining ? car.u : other.u, reachAlong(other), reachAcross(other), other.v * other.dir, false);
  }
  if (player) consider(player.s, player.u, player.halfLength, player.halfWidth, player.vs, true);
  if (chase) consider(chase.s, chase.u, chase.halfLength, chase.halfWidth, chase.vs, false, true);
  return best;
}

/** Counts how long the player has been held up behind this driver. */
export function patience(car: Vehicle, player: Player | null, dt: number, chase: Player | null = null): number {
  // Sirens coming: over to the verge, whichever way the driver is going.
  if (hearsChase(car, chase, player)) return Math.max(car.held, PATIENCE);
  if (!player || car.dir < 0) return 0;
  const lead = car.s - player.s;
  // Once pulled over, stay there until the player is well past (or gives up).
  if (pulledOver(car)) return lead > -14 && lead < 90 ? car.held : 0;
  // A pushy driver on their bumper moves anyone over, and sooner.
  const push = player.push ?? 1;
  const tailing = (car.cruise < SLOW || push > 1) && lead > 0 && lead < 42 && Math.abs(player.u - laneU(car.lane, car.dir)) < 1.6
    && player.vs > 4 && (player.vs < car.cruise + 5 || push > 1);
  return tailing ? car.held + dt * push : Math.max(0, car.held - 2 * dt);
}

/**
 * Whether anyone is alongside, in the way of moving towards `side` (+1 or -1 in
 * `u`): `clear` if not, `yield` if this driver should drop back for them, or
 * `go` if they are the ones to wait. Without that, two abreast brake together.
 */
function alongside(
  car: Vehicle, side: number, others: readonly Vehicle[], player: Player | null,
): 'clear' | 'yield' | 'go' {
  const inTheWay = (s: number, u: number, length: number, width: number): boolean => {
    const across = (u - car.u) * side;
    return across > 0 && across < width + halfWidth(car) + 0.45
      && Math.abs(s - car.s) < length + halfLength(car) + 0.5;
  };
  if (player && inTheWay(player.s, player.u, player.halfLength, player.halfWidth)) return 'yield';
  // A look in the mirror: someone coming up fast on that side is let by first.
  if (player && comingUp(car, side, player)) return 'yield';
  let found: 'clear' | 'go' = 'clear';
  for (const other of others) {
    if (other.id === car.id || !inTheWay(other.s, other.u, reachAlong(other), reachAcross(other))) continue;
    const ahead = (other.s - car.s) * car.dir;
    // The one behind gives way; exactly abreast, the later arrival does.
    if (ahead > 0.05 || (ahead > -0.05 && car.id > other.id)) return 'yield';
    found = 'go';
  }
  return found;
}

/** Whether the player will come by on `side` before this driver could be across. */
function comingUp(car: Vehicle, side: number, player: Player): boolean {
  const behind = (car.s - player.s) * car.dir - halfLength(car) - player.halfLength;
  const closing = player.vs * car.dir - car.v;
  return behind > 0 && closing > 3 && behind < closing * MIRROR
    && (player.u - car.u) * side > MIRROR_SIDE;
}

/** Holds a vehicle, however it is turned, between the barriers. */
export function keepInside(car: Vehicle): Vehicle {
  const reach = reachAcross(car);
  const u = clamp(car.u, landLimit(car.s) + reach, barrierSea(car.s) - reach);
  if (u === car.u) return car;
  // Bounce off only if it was still heading into the rail.
  return { ...car, u, vu: (car.u - u) * car.vu > 0 ? car.vu * -0.25 : car.vu };
}

/** One fixed step of an ordinary or recovering driver. */
export function drive(car: Vehicle, others: readonly Vehicle[], player: Player | null, dt: number, chase: Player | null = null): Vehicle {
  const spec = specOf(car.kind);
  if (car.stun > 0) return keepInside(tumble(car, player, dt));
  const leader = leaderOf(car, others, player, chase);
  const headOn = leader !== null && leader.speed < -2;
  const held = patience(car, player, dt, chase);
  const cruising = bendSpeed(car);
  const siren = held >= PATIENCE && hearsChase(car, chase, player);
  const lane = chooseLane(car, others, player, cruising, held > 1, siren ? SIREN_SETTLE : undefined);
  const since = lane === car.lane ? car.since + dt : 0;
  // With a lane free outside, a driver holding someone up moves over instead of onto the verge.
  const outermost = laneCount(car.s) < lane + 1.92;
  // Once over on the verge it stays there while the road widens beside it: coming
  // back would be into the path of whoever it pulled over for.
  const over = (car.u - laneU(lane, car.dir)) * car.dir > 0.8;
  const waiting = pulledOver({ held }) && (outermost || over);
  // For sirens a driver gets over first and slows once out of the way, not the other way round.
  const clearing = siren && waiting && Math.abs(laneU(lane, car.dir) + car.dir * (car.bias + TURNOUT) - car.u) > 0.7;
  const slowTo = clearing ? Math.max(TURNOUT_SPEED, cruising * SIREN_PACE) : TURNOUT_SPEED;
  const wanted = Math.min(waiting ? Math.min(slowTo, cruising) : cruising, mergeLimit(car));
  let accel = idm(car.v, wanted, leader?.gap ?? Infinity, leader?.speed ?? 0, spec.accel);
  // The model alone eases off too gently to follow a falling limit into a bend.
  if (car.v > wanted) accel = Math.min(accel, Math.max(-HARD_BRAKE, (wanted - car.v) * OVER_SPEED));
  // Easing off for the turnout is gentle, never an emergency stop.
  if (waiting && !leader) accel = Math.max(accel, -2.6);
  if (headOn && leader.gap < 90) accel = Math.min(accel, -clamp((car.v * car.v) / Math.max(leader.gap, 4), 1, HARD_BRAKE));
  // Someone coming the wrong way: get over towards the verge.
  const dodging = headOn && (leader.isPlayer || !!leader.isChase) && leader.gap < 110;
  const away = dodging ? 2.1 : waiting ? TURNOUT : 0;
  const target = laneU(lane, car.dir) + car.dir * (car.bias + away);
  const across = target - car.u;
  // Nobody moves into the side of someone else; they ease off and let a gap open.
  const beside = Math.abs(across) > 0.3 ? alongside(car, Math.sign(across), others, player) : 'clear';
  const blocked = beside !== 'clear';
  if (beside === 'yield' && car.v > 4) accel = Math.min(accel, -1.2);
  const v = Math.max(0, car.v + accel * dt);
  // A car can only move sideways while it rolls, except one stranded across the
  // road: it has to shuffle home or it and the car facing it would wait forever.
  const stranded = car.u * car.dir < STRAY && v < 3;
  const rolling = Math.min(dodging ? 3.4 : siren ? 2.4 : waiting ? 1.7 : 1.1, v * (dodging ? 0.16 : siren ? 0.2 : waiting ? 0.14 : 0.09));
  const reach = stranded ? Math.max(rolling, SHUFFLE) : rolling;
  const vu = blocked ? 0 : damp(car.vu, clamp(across * 0.9, -reach, reach), 5, dt);
  const slide = Math.atan2(vu * car.dir, Math.max(v, 4));
  // A car knocked askew straightens up even before it gets going again.
  const askew = stranded || Math.abs(car.yaw) > 0.4;
  const turn = Math.max(Math.min(1, v / 3) * 1.6, askew ? 0.9 : 0) * dt;
  const error = wrapAngle(slide - car.yaw);
  return keepInside({
    ...car, v, accel, vu, held, lane, since,
    s: car.s + car.dir * v * dt * perMetre(car.s),
    u: car.u + vu * dt,
    yaw: car.yaw + clamp(error, -turn, turn),
    yawRate: 0,
    wheel: car.wheel + v * dt,
  });
}

/** Whether the player is pressed up against this vehicle. */
function shovedBy(car: Vehicle, player: Player | null): boolean {
  return player !== null
    && Math.abs(player.s - car.s) < player.halfLength + halfLength(car) + 0.4
    && Math.abs(player.u - car.u) < player.halfWidth + halfWidth(car) + 0.4;
}

/** Momentum after a collision: the tyres scrub it off while the driver brakes. */
function tumble(car: Vehicle, player: Player | null, dt: number): Vehicle {
  // Easing the brake while pushed lets the player shove a heavy vehicle aside.
  const brake = shovedBy(car, player) ? SHOVED_BRAKE : STUN_BRAKE;
  const slow = brake * dt;
  const v = Math.abs(car.v) <= slow ? 0 : car.v - Math.sign(car.v) * slow;
  const u = car.u + car.vu * dt;
  const vu = car.vu * Math.exp(-3.2 * dt);
  const yawRate = car.yawRate * Math.exp(-2.4 * dt);
  return {
    ...car, u, vu, v, yawRate,
    yaw: wrapAngle(car.yaw + yawRate * dt),
    s: car.s + car.dir * v * dt * perMetre(car.s),
    accel: v === 0 ? 0 : -brake,
    stun: Math.max(0, car.stun - dt),
    wheel: car.wheel + v * dt,
  };
}

/** Stops two vehicles in one lane from ever passing through each other. */
export function separate(cars: readonly Vehicle[]): Vehicle[] {
  const out = [...cars];
  for (let i = 0; i < out.length; i++) {
    const car = out[i]!;
    for (const other of out) {
      if (other.id === car.id) continue;
      const ahead = (other.s - car.s) * car.dir;
      if (ahead <= 0 || Math.abs(other.u - car.u) > halfWidth(car) + halfWidth(other)) continue;
      const room = halfLength(car) + halfLength(other) + 0.25;
      if (ahead >= room) continue;
      // Eased apart over several steps, so nothing is seen to jump.
      out[i] = {
        ...out[i]!, s: car.s - car.dir * Math.min(EASE, room - ahead),
        v: Math.min(car.v, Math.max(0, other.v * other.dir * car.dir)),
      };
    }
  }
  return out;
}
