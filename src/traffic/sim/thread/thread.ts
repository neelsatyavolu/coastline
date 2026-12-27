/**
 * Drives through traffic without waiting behind it. A few times a second it looks
 * at where everything near will be over the next five seconds, and takes the
 * quickest way through: between lanes, along the shoulder or across the line. It
 * slows down only when there is no way through at speed, and then only as much as
 * it takes to reach the next gap.
 */
import { landLimit } from '../../../car/barriers';
import type { CarSpec } from '../../../car/catalog/types';
import type { DriveStyle } from '../../../car/driveStyle';
import type { Line } from '../../../car/pathFollow';
import { speedOf, type CarState } from '../../../car/physics';
import { clamp, wrapAngle } from '../../../core/math';
import { barrierSea, laneCount } from '../../../world/lanes';
import { surfaceGrip } from '../../../world/conditions/grip';
import { roadHeading } from '../../../world/road';
import { laneU, type Lane } from '../lanes';
import { perMetre, type Player, type Vehicle } from '../state';
import { bendPull, forecast, mostPull, TICK, TICKS, type Forecast } from './forecast';
import { curvatureNear } from './curvature';
import { bendLimits, FLAT_OUT, pull, rollOut, type Pace, type Tactic } from './pace';
import { CELL_U, CELLS, createField, search, VEHICLE, WALL, type Way } from './search';
import { curveThrough, smooth } from './smooth';

/** Someone ahead this much quicker, m/s, is still worth falling in behind. */
const CATCH_UP = 8;
/** Seconds between plans. */
const EVERY = 0.1;
/** The most braking counted on for the bends, and the hardest used for traffic, on a dry road, m/s². */
const BEND_BRAKING = 7;
const HARDEST = 11;
/** Room kept beside anything, whatever happens, metres; more for each m/s of difference in speed. */
const BESIDE = 0.3;
const BESIDE_PER_MS = 0.004;
/** Room beside things and barriers it likes to have, and what going without costs. */
const COMFORT = 0.8;
const CLOSE = 0.5;
/** Room kept in front and behind, metres, and seconds of closing speed on top. */
const AHEAD = 1.5;
const AHEAD_TIME = 0.08;
const BEHIND = 2;
/** Room kept from a barrier, metres. */
const RAIL = 0.35;
/** What a metre lost against driving flat out costs. */
const LOST = 0.09;
/** Under this pace, m/s, it looks as if it is stopping: what each m/s less costs, so it does not drop back that far to take a run at a pass. */
const ROLLING = 6;
const DAWDLE = 0.6;
/** Costs, each tick: out of the middle of a lane, and across the centre line. */
const OFF_LANE = 0.02;
const WRONG_SIDE = 0.05;
/** And away from the way it chose last time, at most, so it does not dither between two. */
const CHANGE = 0.03;
/** Seconds after the plan's end within which something in the way counts against it. */
const BEYOND = 3.5;
/** Vehicles further off than this are left out, metres; something coming is met sooner. */
const NEAR_BEHIND = 60;
/** Most the line may cross the road for each metre along it: a car cannot move across at a standstill. */
const STEEPEST = 0.5;
/** How far the car may be off its line before the next plan starts from where it is, metres. */
const LOST_LINE = 0.4;

export interface ThreadPlan {
  readonly line: Line;
  readonly throttle: number;
  readonly brake: number;
  /** Offset it is making for, for whoever only wants to know that. */
  readonly u: number;
}

export interface Threader {
  /** Once a physics step; null if it cannot see any way on. `others` are vehicles that are not ordinary traffic. */
  plan(car: CarState, spec: CarSpec, me: Player, vehicles: readonly Vehicle[], others: readonly Vehicle[], style: DriveStyle, dt: number): ThreadPlan | null;
  /** Which way a pass has just begun, for the cameras. */
  readonly began: -1 | 0 | 1;
  reset(): void;
}

interface Chosen {
  readonly pace: Pace;
  readonly line: Line;
  readonly at: number;
  readonly u: Float64Array;
}

const MIDDLE = (CELLS - 1) / 2;
const NOWHERE = { way: null, pace: null };

export function createThreader(): Threader {
  const field = createField();
  const bend = new Float64Array(TICKS + 1);
  let clock = 0;
  let chosen: Chosen | null = null;
  let began: -1 | 0 | 1 = 0;
  let side = 0;

  /** Marks what is taken and what each place costs, for driving at `pace` from offset `origin`. */
  function layOut(origin: number, pace: Pace, cars: readonly Forecast[], me: Player, style: DriveStyle, kept: Line | null): void {
    const { taken, cost, last } = field;
    const stretch = 1 / perMetre(me.s);
    const comfort = COMFORT * (style.berth ?? 1);
    for (let i = 0; i < TICKS; i++) {
      const row = i * CELLS;
      const s = pace.s[i + 1]!;
      const low = landLimit(s) + me.halfWidth + RAIL;
      const high = barrierSea(s) - me.halfWidth - RAIL;
      const lanes = laneCount(s);
      const before = kept?.(s) ?? NaN;
      for (let c = 0; c < CELLS; c++) {
        const u = origin + (c - MIDDLE) * CELL_U;
        // Already closer to a barrier than it should be, it has a moment to come away.
        const back = i < 5 && (u < low ? u >= origin : u <= origin);
        taken[row + c] = (u < low || u > high) && !back ? WALL : 0;
        const lane = clamp(Math.round((u - 1.9) / 3.5), 0, Math.max(0, Math.floor(lanes + 0.1) - 1));
        const off = Math.min(2, Math.abs(u - (1.9 + lane * 3.5)));
        cost[row + c] = OFF_LANE * off * off + WRONG_SIDE * Math.max(0, 0.9 - u)
          + (kept ? CHANGE * Math.min(1, Math.abs(u - before)) : 0);
      }
    }
    last.fill(0);
    const v = pace.v[TICKS]!;
    for (const car of cars) {
      const long = car.halfLength + me.halfLength;
      // A driver behind in the same strip of road follows, and does not run into the back of the car.
      if (!car.steered && car.dir > 0 && (car.s[0]! - me.s) * stretch < -long && Math.abs(car.u[0]! - me.u) < car.halfWidth[0]! + me.halfWidth) continue;
      for (let i = 0; i < TICKS; i++) {
        const wide = Math.max(car.halfWidth[i]!, car.halfWidth[i + 1]!) + me.halfWidth;
        // Distance to it along the road at the start and the end of the tick.
        const d0 = (car.s[i]! - pace.s[i]!) * stretch;
        const d1 = (car.s[i + 1]! - pace.s[i + 1]!) * stretch;
        const closing = (d0 - d1) / TICK;
        const front = long + AHEAD + Math.max(0, closing) * AHEAD_TIME;
        const back = -(long + BEHIND + Math.max(0, -closing) * 0.5);
        if ((d0 > front && d1 > front) || (d0 < back && d1 < back)) continue;
        // The part of the tick in which the two are side by side.
        const a = closing === 0 ? 0 : (d0 - (closing > 0 ? front : back)) / (d0 - d1);
        const b = closing === 0 ? 1 : (d0 - (closing > 0 ? back : front)) / (d0 - d1);
        const from = clamp(Math.min(a, b), 0, 1);
        const to = clamp(Math.max(a, b), 0, 1);
        const u0 = car.u[i]! + (car.u[i + 1]! - car.u[i]!) * from;
        const u1 = car.u[i]! + (car.u[i + 1]! - car.u[i]!) * to;
        const margin = wide + BESIDE + Math.abs(closing) * BESIDE_PER_MS;
        const left = Math.min(u0, u1) - margin - (car.dir < 0 ? car.outward : 0);
        const right = Math.max(u0, u1) + margin + (car.dir > 0 ? car.outward : 0);
        mark(i * CELLS, origin, left, right, comfort);
      }
      // What it would be up against just after the plan ends.
      const gap = (car.s[TICKS]! - pace.s[TICKS]!) * stretch - long - AHEAD;
      const closing = v - car.vs;
      if (gap <= -long || closing <= 0.5) continue;
      const time = Math.max(0, gap) / closing;
      if (time > BEYOND) continue;
      const worth = (BEYOND - time) * (car.dir < 0 ? 1.2 : 0.5);
      const reach = car.halfWidth[TICKS]! + me.halfWidth + BESIDE;
      for (let c = toCell(origin, car.u[TICKS]! - reach); c <= toCell(origin, car.u[TICKS]! + reach); c++) {
        if (c >= 0 && c < CELLS) last[c] = Math.max(last[c]!, worth);
      }
    }
  }

  const toCell = (origin: number, u: number): number => Math.round((u - origin) / CELL_U) + MIDDLE;

  function mark(row: number, origin: number, left: number, right: number, comfort: number): void {
    const a = (left - origin) / CELL_U + MIDDLE;
    const b = (right - origin) / CELL_U + MIDDLE;
    const more = comfort / CELL_U;
    for (let c = Math.max(0, Math.floor(a - more)); c <= Math.min(CELLS - 1, Math.ceil(b + more)); c++) {
      if (c > a && c < b) field.taken[row + c]! ||= VEHICLE;
      else {
        const short = 1 - (c <= a ? a - c : c - b) / more;
        if (short > 0) field.cost[row + c]! += CLOSE * short * short;
      }
    }
  }

  /** The ways of slowing down worth trying, gentlest first. */
  function tactics(speed: number, me: Player, cars: readonly Forecast[]): Tactic[] {
    const list: Tactic[] = [FLAT_OUT];
    for (const seconds of [0.6, 1.5, 3]) list.push({ accel: 0, seconds });
    const hardest = HARDEST * surfaceGrip.value;
    for (const accel of [-3, -hardest / 2, -hardest]) for (const seconds of [0.6, 1.2, 2.1]) list.push({ accel, seconds });
    // Falling in behind something ahead at its own speed.
    const leaders = cars
      .filter((c) => c.dir > 0 && c.s[0]! > me.s && c.s[0]! < me.s + 40 + speed * 3 && c.vs < speed + CATCH_UP)
      .sort((a, b) => a.s[0]! - b.s[0]!)
      .slice(0, 3);
    for (const { vs } of leaders) for (const accel of [-5, -hardest]) list.push({ accel, seconds: Infinity, until: Math.max(0, vs) });
    // Or getting clear of someone alongside first, to slot in between the two.
    for (const { vs } of leaders) for (const after of [0.9, 1.8]) list.push({ accel: -hardest, seconds: Infinity, until: Math.max(0, vs), after });
    list.push({ accel: -hardest, seconds: Infinity });
    return list;
  }

  function decide(car: CarState, spec: CarSpec, me: Player, vehicles: readonly Vehicle[], others: readonly Vehicle[], style: DriveStyle): Chosen | null {
    const speed = speedOf(car);
    const range = 80 + (speed + 35) * TICK * TICKS;
    const near = (c: Vehicle): boolean => c.s - me.s > -NEAR_BEHIND && c.s - me.s < range;
    const cars = vehicles.filter(near).map((c) => forecast(c, me, false)).concat(others.filter(near).map((c) => forecast(c, me, true)));
    // Carry on from the last line unless the car has been knocked off it.
    const planned = chosen ? chosen.line(me.s) : NaN;
    const kept = Math.abs(planned - me.u) < LOST_LINE;
    const relative = wrapAngle(car.heading + Math.atan2(car.vr, Math.max(4, car.vf)) - roadHeading(me.s));
    const u = kept ? planned : me.u;
    const slope = kept
      ? clamp(chosen!.line(me.s + 0.5) - chosen!.line(me.s - 0.5), -STEEPEST, STEEPEST)
      : clamp(Math.tan(clamp(relative, -1, 1)), -0.3, 0.3) / perMetre(me.s);
    const across = slope * speed * perMetre(me.s);
    const limits = bendLimits(me.s, speed, style.cruise, bendPull(style.cornering), Math.min(BEND_BRAKING, style.braking) * surfaceGrip.value);
    const most = mostPull(style.cornering);
    const options = tactics(speed, me, cars);
    /** The quickest pace with a way through; `forced` takes the way that touches the least. */
    const pick = (forced: boolean): { way: Way; pace: Pace } | null => {
      let best: { way: Way; pace: Pace; score: number } | null = null;
      let furthest = 0;
      for (const tactic of options) {
        const pace = rollOut(spec, me.s, speed, limits, tactic);
        furthest = Math.max(furthest, pace.s[TICKS]!);
        const lost = (furthest - pace.s[TICKS]!) * LOST + Math.max(0, ROLLING - Math.min(...pace.v)) * DAWDLE;
        if (best && lost >= best.score) continue;
        layOut(u, pace, cars, me, style, kept ? chosen!.line : null);
        for (let i = 0; i <= TICKS; i++) bend[i] = pace.v[i]! ** 2 * curvatureNear(pace.s[i]!);
        const way = search({ origin: u, ...field }, across, pace.v, bend, most, forced);
        if (way.reach === TICKS && way.cost + lost < (best?.score ?? Infinity)) best = { way, pace, score: way.cost + lost };
      }
      return best;
    };
    const { way, pace } = pick(false) ?? pick(true) ?? NOWHERE;
    if (!way || !pace) return null;
    layOut(u, pace, cars, me, style, kept ? chosen!.line : null);
    const home = (i: number, x: number): number => {
      const lane = clamp(Math.round((x - 1.9) / 3.5), 0, Math.floor(laneCount(pace.s[i]!) + 0.1) - 1);
      const middle = 1.9 + lane * 3.5;
      return Math.abs(x - middle) < 0.5 ? middle : x;
    };
    const points = smooth({ origin: u, ...field }, way, u, across, home);
    return { pace, u: points, line: curveThrough(pace.s, points, slope), at: clock };
  }

  function controls(car: CarState, spec: CarSpec, plan: Chosen): { throttle: number; brake: number } {
    const speed = speedOf(car);
    // The speed it should have a moment from now.
    const at = (clock - plan.at + 0.2) / TICK;
    const i = Math.min(TICKS - 1, Math.floor(at));
    const wanted = plan.pace.v[i]! + (plan.pace.v[i + 1]! - plan.pace.v[i]!) * Math.min(1, at - i);
    const accel = (wanted - speed) / 0.2;
    if (accel >= -0.4) return { throttle: clamp((accel + 0.4) / Math.max(1, pull(spec, speed) * 0.8), 0, 1), brake: 0 };
    return { throttle: 0, brake: clamp((-accel * spec.mass) / spec.brakeForce, 0, 1) };
  }

  return {
    get began() { return began; },
    plan(car, spec, me, vehicles, others, style, dt) {
      clock += dt;
      began = 0;
      if (!chosen || clock - chosen.at >= EVERY) {
        chosen = decide(car, spec, me, vehicles, others, style);
        if (!chosen) return null;
        const next = chosen.u[5]!;
        const now: Lane | -1 = next < 0.4 ? -1 : clamp(Math.round((next - laneU(0, 1)) / 3.5), 0, 2) as Lane;
        if (now !== side) began = now > side ? 1 : -1;
        side = now;
      }
      return { line: chosen.line, u: chosen.u[5]!, ...controls(car, spec, chosen) };
    },
    reset() {
      chosen = null;
      began = 0;
      side = 0;
    },
  };
}
