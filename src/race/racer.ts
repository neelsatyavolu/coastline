/**
 * How the other drivers race. Each follows the racing line as fast as its grip
 * allows round the corners ahead, and pulls out to pass whatever is slower in
 * front, using the whole road: there is no oncoming traffic on the course. Each
 * is a traffic `Vehicle`, so the traffic contact and drawing code serve it.
 */
import { clamp, damp } from '../core/math';
import { VEHICLES } from '../traffic/specs';
import { halfLength, halfWidth, perMetre, type Vehicle } from '../traffic/sim/state';
import { cornerSpeed } from '../world/bendSpeed';
import { racingLine, trackEdges } from './course';
import type { Tune } from './level';

export const RACER_KIND = VEHICLES.findIndex((v) => v.id === 'coupe');

/** Something on the course to keep clear of: another racer or the player. */
export interface Rival {
  readonly s: number;
  readonly u: number;
  /** Speed along the road. */
  readonly v: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

export const asRival = (car: Vehicle): Rival => ({
  s: car.s, u: car.u, v: car.v, halfLength: halfLength(car), halfWidth: halfWidth(car),
});

export interface RacerFrame {
  readonly dt: number;
  /** Seconds since the green light; negative before it. */
  readonly sinceGo: number;
  /** How far the player is ahead of this car, m. */
  readonly playerLead: number;
  /** The car has crossed the line and is slowing to a stop. */
  readonly finished: boolean;
}

/** Fastest the car steps across the road, m/s. */
const SIDEWAYS = 5;
/** How far ahead a car in front makes it think of passing, s of closing. */
const PASS_LOOK = 2.2;
const PASS_REACH = 40;
/** Space it leaves beside a car it passes, m. */
const PASS_ROOM = 0.6;
/** Gap it keeps behind a car it cannot get by, m. */
const QUEUE_GAP = 2.5;
/** Speed it slows to after the line, m/s². */
const COAST = 6;

export function gridRacer(id: number, paint: number, s: number, u: number): Vehicle {
  return {
    id, kind: RACER_KIND, paint, plate: id, dir: 1, s, u, v: 0, vu: 0, yaw: 0, yawRate: 0,
    cruise: 0, bias: 0, accel: 0, stun: 0, held: 0, wheel: 0, lane: 0, since: 0,
  };
}

const overlapsAcross = (car: Vehicle, o: Rival, u: number, margin: number): boolean =>
  Math.abs(o.u - u) < o.halfWidth + halfWidth(car) + margin;

/** The cars ahead and near enough to matter, nearest first. */
function ahead(car: Vehicle, field: readonly Rival[]): Rival[] {
  return field
    .filter((o) => {
      const gap = o.s - car.s - o.halfLength - halfLength(car);
      // A car alongside is not in front: it is kept clear of by not stepping across into it.
      return gap > 0 && gap < Math.max(PASS_REACH, (car.v - o.v) * PASS_LOOK);
    })
    .sort((a, b) => a.s - b.s);
}

/** The offset to aim for: the racing line, or beside whatever is in the way on it. */
export function chooseLine(car: Vehicle, field: readonly Rival[]): number {
  const { lo, hi } = trackEdges(car.s);
  const line = clamp(racingLine(car.s), lo, hi);
  const blocking = ahead(car, field).filter((o) => overlapsAcross(car, o, line, PASS_ROOM));
  if (blocking.length === 0) return line;
  const first = blocking[0]!;
  const room = first.halfWidth + halfWidth(car) + PASS_ROOM;
  const options = [first.u - room, first.u + room]
    .filter((u) => u >= lo && u <= hi)
    .filter((u) => !field.some((o) => o !== first && Math.abs(o.s - car.s) < 12 && overlapsAcross(car, o, u, 0.3)));
  if (options.length === 0) return car.u;
  // The side nearer where it is now, so it does not swerve across the car it is passing.
  return options.reduce((best, u) => (Math.abs(u - car.u) < Math.abs(best - car.u) ? u : best));
}

/** The fastest it can go without running into what is in front of it where it is about to be. */
function followLimit(car: Vehicle, field: readonly Rival[], brake: number): number {
  const u = car.u + car.vu * 0.35;
  let limit = Infinity;
  for (const o of field) {
    if (o.s <= car.s || !overlapsAcross(car, o, u, 0.1)) continue;
    const gap = o.s - car.s - o.halfLength - halfLength(car) - QUEUE_GAP;
    limit = Math.min(limit, Math.max(0, o.v + Math.sign(gap) * Math.sqrt(2 * brake * Math.abs(gap))));
  }
  return limit;
}

/** Eases off well ahead of the player, pushes on well behind, as the level allows. */
export function pace(tune: Tune, playerLead: number): number {
  const lead = -playerLead;
  const ahead = clamp((lead - 60) / 240, 0, 1);
  const behind = clamp((-lead - 60) / 240, 0, 1);
  return 1 - tune.easeAhead * ahead + tune.pushBehind * behind;
}

/** Sliding and turning after a knock, until it has gathered itself up. */
function knocked(car: Vehicle, dt: number): Vehicle {
  const s = car.s + car.v * perMetre(car.s) * dt;
  const { lo, hi } = trackEdges(s);
  return {
    ...car, s, u: clamp(car.u + car.vu * dt, lo, hi), v: Math.max(0, car.v - 4 * dt),
    vu: damp(car.vu, 0, 3, dt), yaw: car.yaw + car.yawRate * dt, yawRate: damp(car.yawRate, 0, 3, dt),
    stun: Math.max(0, car.stun - Math.max(dt, car.stun * dt * 2)), wheel: car.wheel + car.v * dt,
  };
}

/** Speed it wants now: the corners ahead, the top of its gearing, what is in front, and the line. */
function targetSpeed(car: Vehicle, field: readonly Rival[], tune: Tune, frame: RacerFrame): number {
  if (frame.finished) return Math.max(0, car.v - COAST * frame.dt);
  if (frame.sinceGo < tune.reaction) return 0;
  const factor = pace(tune, frame.playerLead);
  return Math.min(
    tune.top * factor,
    cornerSpeed(car.s, 1, tune.brake, tune.grip * Math.min(1, factor)),
    followLimit(car, field, tune.brake),
  );
}

export function racerStep(car: Vehicle, field: readonly Rival[], tune: Tune, frame: RacerFrame): Vehicle {
  const { dt } = frame;
  if (!(dt > 0)) return car;
  if (car.stun > 0.01) return knocked(car, dt);
  const lane = frame.sinceGo < tune.reaction ? car.u : chooseLine(car, field);
  const target = targetSpeed(car, field, tune, frame);
  // Power runs out with speed; drag takes the rest, so it tops out at `top`.
  const drive = Math.min(tune.launch, tune.power / Math.max(car.v, 1));
  const drag = (tune.power * car.v * car.v) / tune.top ** 3;
  const v = target > car.v
    ? Math.min(target, car.v + Math.max(0, drive - drag) * dt)
    : Math.max(target, car.v - tune.brake * dt, 0);

  const wanted = clamp((lane - car.u) * 1.6, -SIDEWAYS, SIDEWAYS) * Math.min(1, v / 8);
  // Never steps sideways into a car alongside.
  const blocked = field.some((o) => Math.abs(o.s - car.s) < o.halfLength + halfLength(car) + 1
    && Math.sign(o.u - car.u) === Math.sign(wanted) && overlapsAcross(car, o, car.u + wanted * 0.4, 0.15));
  const vu = blocked ? 0 : damp(car.vu, wanted, 6, dt);
  const s = car.s + v * perMetre(car.s) * dt;
  const { lo, hi } = trackEdges(s);
  return {
    ...car, s, u: clamp(car.u + vu * dt, lo, hi), v, vu, yaw: damp(car.yaw, Math.atan2(vu, Math.max(v, 6)), 6, dt),
    yawRate: 0, stun: 0, accel: (v - car.v) / dt, wheel: car.wheel + v * dt,
  };
}
