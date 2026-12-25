/**
 * People on foot near the road: hikers on the shoulder and, in towns, people
 * crossing the street. Nobody is ever hurt: anyone a car would reach within
 * LEAP_WARNING seconds leaps clear. If the player's car then runs through the
 * spot they leapt from, that counts as forcing them to jump (a `person` crash,
 * a strike towards being wanted). Pure apart from the deterministic layout.
 */
import { landLimit } from '../car/barriers';
import { clamp } from '../core/math';
import { hash } from '../core/noise';
import { barrierSea, halfWidth as roadHalfWidth } from '../world/lanes';
import { lateralX } from '../world/road';
import { townNear } from '../world/towns';

/** A car reaching someone within this many seconds makes them leap. */
export const LEAP_WARNING = 1.5;
export const LEAP_TIME = 0.45;
/** Seconds sat on the verge getting over it. */
export const SHAKEN = 2.2;
/** How long after a leap the player's car may still be counted as forcing it. */
export const BLAME_TIME = 2.5;
/** Radius of the spot someone leapt from, metres. */
export const SPOT = 0.45;
export const CELL = 250;

export type Mode = 'walk' | 'wait' | 'cross' | 'leap' | 'shaken';

export interface Walker {
  readonly id: number;
  readonly s: number;
  readonly u: number;
  /** Walking direction: +1 up the road (or towards the sea when crossing), -1 the other way. */
  readonly way: 1 | -1;
  readonly mode: Mode;
  /** Seconds into the current mode. */
  readonly t: number;
  /** How long the current wait lasts. */
  readonly until: number;
  /** Where a leap started and ends. */
  readonly from: { readonly s: number; readonly u: number };
  readonly to: { readonly s: number; readonly u: number };
  /** The player's car made this leap, and it has not yet been counted. */
  readonly blame: number;
  readonly crosser: boolean;
  /** Home along the road; walkers pace either side of it. */
  readonly home: number;
  readonly look: number;
}

/** A car as people see it: world position (`z = -s`), heading and speed. */
export interface Mover {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly speed: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly player: boolean;
  /** The car itself, when the rest describes the path it sweeps backwards or sideways. */
  readonly body?: Pick<Mover, 'heading' | 'halfLength' | 'halfWidth'>;
}

/** Shoulder spot inland, between the road edge and the barrier. */
const shoulder = (s: number): number => clamp(-(roadHalfWidth(s) + 0.9), landLimit(s) + 0.45, -roadHalfWidth(s) - 0.2);

/** Everyone whose home lies in road cell `cell`, as they start. */
export function peopleInCell(cell: number): Walker[] {
  const out: Walker[] = [];
  const base = cell * CELL;
  const town = townNear(base + CELL / 2);
  const count = town ? 3 : hash(cell, 401) < 0.3 ? 1 : 0;
  for (let i = 0; i < count; i++) {
    const s = base + hash(cell, 410 + i) * CELL;
    const crosser = town !== null && i < 2 && s > town.streetStart && s < town.end;
    const u = crosser ? landLimit(s) + 0.5 : shoulder(s);
    out.push({
      id: cell * 8 + i, s, u, way: hash(cell, 420 + i) < 0.5 ? 1 : -1, mode: crosser ? 'wait' : 'walk', t: 0,
      until: 2 + hash(cell, 430 + i) * 8, from: { s, u }, to: { s, u }, blame: 0, crosser, home: s, look: Math.floor(hash(cell, 440 + i) * 12),
    });
  }
  return out;
}

const relative = (car: Mover, s: number, u: number) => inFrame(car, lateralX(s, u), -s);

/** Where a point is in the car's frame: metres ahead of its middle and to its right. */
export function inFrame(car: Mover, x: number, z: number): { ahead: number; right: number } {
  const dx = x - car.x;
  const dz = z - car.z;
  const fx = Math.sin(car.heading);
  const fz = -Math.cos(car.heading);
  return { ahead: dx * fx + dz * fz, right: dx * -fz + dz * fx };
}

/** The car that would reach this spot first within LEAP_WARNING, if any. */
export const threat = (s: number, u: number, cars: readonly Mover[]) => threatAt(lateralX(s, u), -s, cars);

/** The same for a point in the world. */
export function threatAt(x: number, z: number, cars: readonly Mover[], warning = LEAP_WARNING): { car: Mover; right: number } | null {
  let best: { car: Mover; right: number; when: number } | null = null;
  for (const car of cars) {
    const { ahead, right } = inFrame(car, x, z);
    if (Math.abs(right) > car.halfWidth + 0.75 || ahead < -car.halfLength - 0.3) continue;
    const reach = ahead - car.halfLength - 0.3;
    const when = reach <= 0 ? 0 : car.speed > 0.5 ? reach / car.speed : Infinity;
    if (when > warning) continue;
    if (!best || when < best.when) best = { car, right, when };
  }
  return best;
}

const clear = (s: number, u: number, cars: readonly Mover[]): boolean =>
  cars.every((car) => {
    const { ahead, right } = relative(car, s, u);
    return Math.abs(right) > car.halfWidth + 2.5 || ahead < -car.halfLength - 2 || ahead - car.halfLength > Math.max(30, car.speed * 6);
  });

/** Where to leap: sideways out of the car's path, kept between the barriers. */
function landing(w: Walker, car: Mover, right: number): { s: number; u: number } {
  const side = right >= 0 ? 1 : -1;
  const distance = car.halfWidth + 1.3 - Math.abs(right) + 0.6;
  // Sideways in the car's frame, then into road terms (u grows to the car's right going up the road).
  const facing = Math.cos(car.heading) >= 0 ? 1 : -1;
  let u = w.u + side * distance * facing;
  const low = landLimit(w.s) + 0.35;
  const high = barrierSea(w.s) - 0.35;
  // Against a barrier there is no room that way: hop over it instead.
  if (u < low) u = low - 1.2;
  if (u > high) u = high + 1.2;
  return { s: w.s, u };
}

/** Whether the player's car covers the spot someone leapt from. */
const throughSpot = (w: Walker, player: Mover | undefined): boolean => {
  if (!player) return false;
  const { ahead, right } = relative(player, w.from.s, w.from.u);
  return Math.abs(ahead) < player.halfLength + SPOT && Math.abs(right) < player.halfWidth + SPOT;
};

export interface PeopleStep {
  readonly walkers: readonly Walker[];
  /** Ids of people the player has just forced to jump. */
  readonly forced: readonly number[];
}

/** One step for everyone: walking, crossing, leaping clear and blame. */
export function stepPeople(walkers: readonly Walker[], cars: readonly Mover[], dt: number): PeopleStep {
  const forced: number[] = [];
  const player = cars.find((c) => c.player);
  const next = walkers.map((w): Walker => {
    let blame = Math.max(0, w.blame - dt);
    if (w.blame > 0 && throughSpot(w, player)) {
      forced.push(w.id);
      blame = 0;
    }
    const t = w.t + dt;
    if (w.mode === 'leap') {
      if (t < LEAP_TIME) return { ...w, t, blame };
      return { ...w, ...w.to, mode: 'shaken', t: 0, until: SHAKEN, blame };
    }
    const danger = threat(w.s, w.u, cars);
    if (danger) {
      const to = landing(w, danger.car, danger.right);
      return { ...w, mode: 'leap', t: 0, from: { s: w.s, u: w.u }, to, blame: danger.car.player ? BLAME_TIME : blame };
    }
    switch (w.mode) {
      case 'shaken':
        if (t < w.until) return { ...w, t, blame };
        // Back to the side they came from, or on along the shoulder.
        return w.crosser
          ? { ...w, mode: 'wait', t: 0, until: 3, u: w.u > 0 ? barrierSea(w.s) - 0.5 : landLimit(w.s) + 0.5, way: w.u > 0 ? -1 : 1, blame }
          : { ...w, mode: 'walk', t: 0, u: shoulder(w.s), blame };
      case 'wait':
        if (t < w.until || !clear(w.s, w.u, cars)) return { ...w, t, blame };
        return { ...w, mode: 'cross', t: 0, blame };
      case 'cross': {
        const u = w.u + w.way * 1.45 * dt;
        const edge = w.way > 0 ? barrierSea(w.s) - 0.5 : landLimit(w.s) + 0.5;
        if ((u - edge) * w.way >= 0) return { ...w, u: edge, mode: 'wait', t: 0, until: 4 + (w.id % 5) * 2, way: (-w.way) as 1 | -1, blame };
        return { ...w, u, t, blame };
      }
      default: {
        const s = w.s + w.way * 1.3 * dt;
        const turn = Math.abs(s - w.home) > 35 && (s - w.home) * w.way > 0;
        return { ...w, s, u: shoulder(s), t, way: turn ? ((-w.way) as 1 | -1) : w.way, blame };
      }
    }
  });
  return { walkers: next, forced };
}

/** Where someone is drawn mid-leap: the ground track and the height of the arc. */
export function leapPose(w: Walker): { s: number; u: number; lift: number } {
  if (w.mode !== 'leap') return { s: w.s, u: w.u, lift: 0 };
  const k = clamp(w.t / LEAP_TIME, 0, 1);
  return { s: w.from.s + (w.to.s - w.from.s) * k, u: w.from.u + (w.to.u - w.from.u) * k, lift: Math.sin(k * Math.PI) * 0.7 };
}
