/**
 * People out on the sidewalks. Nobody is ever hurt: anyone a car would reach leaps clear, sits a
 * moment and walks back. The rules are the coast's (`police/people.ts`), in the town's own streets.
 */
import { hash } from '../../core/noise';
import { BLAME_TIME, inFrame, LEAP_TIME, SHAKEN, SPOT, threatAt, type Mover } from '../../police/people';
import { clearanceAt } from './ground';
import { PROFILES, type Road, type Town } from './layout';
import { headingOf, sampleAt } from './path';

/** Metres of sidewalk between one possible walker and the next. */
const EVERY = 34;
/** How far from home someone turns back, m. */
const STROLL = 60;
/** A car going by this fast (m/s), this near (m), has people stop and look for this long (s). */
const RACKET = 21;
const EARSHOT = 32;
const STARE = 1.6;
/** Seconds before a car arrives that people leap: late, or everyone outside a bend would dive at each one that takes it. */
const NERVE = 0.8;

/** Someone's beat: a stretch of one sidewalk. */
export interface Beat {
  readonly id: number;
  readonly road: Road;
  readonly side: 1 | -1;
  /** Metres out from the middle of the road. */
  readonly out: number;
  readonly low: number;
  readonly high: number;
  readonly start: number;
  readonly x: number;
  readonly z: number;
  /** Walking speed, m/s; joggers run. */
  readonly pace: number;
  readonly dog: boolean;
  /** Which clothes, skin and hair, 0 to 1. */
  readonly look: number;
}

export type Mode = 'walk' | 'stare' | 'leap' | 'shaken' | 'back';

export interface Walker {
  readonly beat: Beat;
  readonly mode: Mode;
  /** Seconds into it. */
  readonly t: number;
  readonly s: number;
  readonly way: 1 | -1;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** Metres walked, for the legs. */
  readonly walked: number;
  readonly from: { readonly x: number; readonly z: number };
  readonly to: { readonly x: number; readonly z: number };
  /** Seconds in which the player's car may still be counted as the reason for the leap. */
  readonly blame: number;
}

/** Everyone who could be out, all over town. */
export function beats(t: Town): readonly Beat[] {
  const all: Beat[] = [];
  for (const road of t.roads) {
    if (road.cls === 'highway') continue;
    const main = road.cls === 'arterial';
    const room = (node: number) => (t.nodes[node]?.radius ?? 0) + 5;
    const first = room(road.from), last = road.path.length - room(road.to);
    for (let k = 0; first + (k + 0.5) * EVERY < last; k++) {
      const roll = (n: number) => hash(road.id * 131 + k, 900 + n);
      if (roll(0) > (main ? 0.55 : 0.5)) continue;
      const start = first + (k + roll(1)) * EVERY;
      if (start > last) continue;
      const side = roll(2) < 0.5 ? 1 : -1;
      // Between the hydrants by the kerb and the bus shelters at the back.
      const out = PROFILES[road.cls].kerb + (main ? 1.12 : 1.2) + roll(3) * 0.3;
      const jogs = roll(4) < 0.18;
      const p = sampleAt(road.path, start);
      all.push({
        id: all.length, road, side, out, start, low: Math.max(first, start - STROLL), high: Math.min(last, start + STROLL),
        x: p.x - p.tz * side * out, z: p.z + p.tx * side * out,
        pace: jogs ? 2.7 + roll(5) * 0.7 : 1.15 + roll(5) * 0.4, dog: !jogs && roll(6) < 0.22, look: roll(7),
      });
    }
  }
  return all;
}

/** Where on the sidewalk a beat is at distance `s`, and which way it runs there. */
function spot({ road, side, out }: Beat, s: number, way: number) {
  const p = sampleAt(road.path, s);
  return { x: p.x - p.tz * side * out, z: p.z + p.tx * side * out, heading: headingOf(p.tx * way, p.tz * way) };
}

export function setOut(beat: Beat): Walker {
  const way = hash(beat.id, 920) < 0.5 ? 1 : -1;
  const at = spot(beat, beat.start, way);
  return { beat, mode: 'walk', t: 0, s: beat.start, way, ...at, walked: beat.look * 9, from: at, to: at, blame: 0 };
}

/** Sideways out of the car's path: away from the road if they are near its middle, or where there is room if a wall is in the way. */
function landing({ x, z, s, beat }: Walker, car: Mover, right: number) {
  const p = sampleAt(beat.road.path, s);
  const lawn = (p.tx * Math.sin(car.heading) - p.tz * Math.cos(car.heading)) * beat.side >= 0 ? 1 : -1;
  const side = Math.abs(right) < car.halfWidth ? lawn : right >= 0 ? 1 : -1;
  const aim = (way: number) => {
    const distance = car.halfWidth + 1.7 - way * right;
    const to = { x: x + Math.cos(car.heading) * way * distance, z: z + Math.sin(car.heading) * way * distance };
    return { to, room: clearanceAt(to.x, to.z) };
  };
  const near = aim(side);
  if (near.room > 0.3) return near.to;
  const other = aim(-side);
  return other.room > near.room ? other.to : near.to;
}

/** A car as the people in its way see it: pointing the way it is going, backwards or sideways too, and as wide as it is that way on. */
export function travelling(car: Mover, vf: number, vr: number): Mover {
  if (Math.hypot(vf, vr) < 1) return car;
  const slip = Math.atan2(vr, vf), along = Math.abs(Math.cos(slip)), across = Math.abs(Math.sin(slip));
  return {
    ...car, body: car, heading: car.heading + slip,
    halfLength: along * car.halfLength + across * car.halfWidth, halfWidth: across * car.halfLength + along * car.halfWidth,
  };
}

/** The car itself is over a point, whichever way it is moving. */
const covers = (car: Mover, x: number, z: number): boolean => {
  const own = car.body ?? car;
  const { ahead, right } = inFrame({ ...car, ...own }, x, z);
  return Math.abs(ahead) < own.halfLength + SPOT && Math.abs(right) < own.halfWidth + SPOT;
};

/** One step for one person; `forced` once the player has driven through where they stood. */
export function stepWalker(w: Walker, cars: readonly Mover[], dt: number): { walker: Walker; forced: boolean } {
  const player = cars.find((c) => c.player);
  const forced = w.blame > 0 && !!player && covers(player, w.from.x, w.from.z);
  const blame = forced ? 0 : Math.max(0, w.blame - dt);
  const t = w.t + dt;
  const now = (next: Partial<Walker>) => ({ walker: { ...w, t, blame, ...next }, forced });
  if (w.mode === 'leap') {
    if (t < LEAP_TIME) {
      const k = t / LEAP_TIME;
      return now({ x: w.from.x + (w.to.x - w.from.x) * k, z: w.from.z + (w.to.z - w.from.z) * k });
    }
    return now({ ...w.to, mode: 'shaken', t: 0 });
  }
  const danger = threatAt(w.x, w.z, cars, NERVE);
  if (danger) {
    const to = landing(w, danger.car, danger.right);
    return now({
      mode: 'leap', t: 0, from: { x: w.x, z: w.z }, to, heading: headingOf(to.x - w.x, to.z - w.z),
      blame: danger.car.player ? BLAME_TIME : blame,
    });
  }
  const { beat } = w;
  if (w.mode === 'shaken') return now(t < SHAKEN ? {} : { mode: 'back', t: 0 });
  if (w.mode === 'back') {
    const home = spot(beat, w.s, w.way);
    const dx = home.x - w.x, dz = home.z - w.z, left = Math.hypot(dx, dz), go = 1.4 * dt;
    if (left <= go) return now({ ...home, mode: 'walk', t: 0 });
    return now({ x: w.x + dx / left * go, z: w.z + dz / left * go, heading: headingOf(dx, dz), walked: w.walked + go });
  }
  const loud = cars.find((c) => c.speed > RACKET && Math.hypot(c.x - w.x, c.z - w.z) < EARSHOT);
  if (loud) return now({ mode: 'stare', t: 0, heading: headingOf(loud.x - w.x, loud.z - w.z) });
  if (w.mode === 'stare' && t < STARE) return now({});
  const s = w.s + w.way * beat.pace * dt;
  const turn = s > beat.high || s < beat.low;
  const way = turn ? (-w.way as 1 | -1) : w.way;
  const next = Math.min(beat.high, Math.max(beat.low, s));
  return now({ mode: 'walk', s: next, way, ...spot(beat, next, way), walked: w.walked + beat.pace * dt });
}
