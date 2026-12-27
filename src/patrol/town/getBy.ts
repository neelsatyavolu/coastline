/** How a town driver gets by what stands in the road, and through a junction without driving into anyone. */
import { clamp } from '../../core/math';
import { bodies, endNode, lanePoint, turnFor, type Car, type Obstacle, type Round } from './car';
import { PROFILES, town, type Road } from './layout';
import { sampleAt } from './path';
import { clearFor, STRIDE, type Shape, type Step } from './sight';

/** The room drivers want beside them to change lane, m. */
const BESIDE = { ahead: 11, behind: 14 };
/** How far off drivers look for a way round what stands ahead, m. */
export const LOOK = 75;
/** Room left beside it, and how far off its line a car goes inside its own lane or in a turn, m. */
const BERTH = 0.35;
const LANE_ROOM = 1.2;
const TURN_ROOM = 2.4;
/** How far back from the police at work a blocked driver waits, and from anything else it must pull out round, m, and for how long before going over the line, s. */
const STAND_OFF = 7;
const PULL_OUT = 4;
const OVER_AFTER = 3;
/** The pace past them, m/s. */
const PAST_SCENE = 8;
/** How fast a car moves across to get round something and back to its line, m/s, and the most it does per metre driven. */
export const SIDEWAYS = { out: 2.4, back: 1.3 };
const SHARPEST = 0.6;
/** Seconds two cars wait for each other in a junction. */
const GIVE_UP = 5;

/** The spots the car will drive through next: down its lane, round the corner and on. */
function wayOf(car: Car, road: Road, reach: number): Step[] {
  const way: Step[] = [];
  let { s } = car;
  let turn = car.turn;
  if (!turn) {
    const stop = road.path.length - (car.plan?.road === road.id ? 14 : town().nodes[endNode(road, car.dir)]!.radius);
    const offset = PROFILES[road.cls].lanes[car.lane]!;
    for (; s < stop && way.length * STRIDE < reach; s += STRIDE) way.push(lanePoint(road, car.dir, s, offset));
    if (way.length * STRIDE >= reach || !car.plan) return way;
    turn = car.next ??= turnFor(car, road);
    s = Math.max(0, s - stop);
  }
  for (; s < turn.path.length && way.length * STRIDE < reach; s += STRIDE) way.push(sampleAt(turn.path, s));
  const next = town().roads[turn.road]!;
  const offset = PROFILES[next.cls].lanes[turn.lane]!;
  s = (turn.road === car.road ? 14 : town().nodes[turn.node]!.radius) + s - turn.path.length;
  for (; s < next.path.length && way.length * STRIDE < reach; s += STRIDE) way.push(lanePoint(next, turn.dir, s, offset));
  return way;
}

/** How to get by whatever stands ahead: across its own lane, in the next one, or over the line once nothing is coming. */
export function wayRound(car: Car, road: Road, near: readonly Obstacle[], lanes: Map<string, Car[]>): Round | null {
  const own = bodies[car.vehicle.kind]!;
  const way = wayOf(car, road, clamp(car.v * car.v / 5 + 28, 34, LOOK));
  if (way.length === 0) return null;
  // As fast across as `traffic.ts` steers it: a car at speed needs a longer run, one at a crawl hardly any.
  const veer = (target: number) => Math.min(SHARPEST, (target === 0 ? SIDEWAYS.back : SIDEWAYS.out) / Math.max(car.v, 1));
  const free = (target: number) => clearFor(way, car.shift, target, own, near, BERTH, veer(target));
  if (car.shift === 0 && free(0) === Infinity) return null;
  const { lanes: offsets, kerb } = PROFILES[road.cls];
  const here = offsets[car.lane]!;
  // Within its lane, and onto the shoulder from the outside one.
  const inside = car.turn ? -TURN_ROOM : car.lane > 0 ? -LANE_ROOM : own.halfWidth + 0.2 - here;
  const outside = car.turn ? TURN_ROOM : car.lane < offsets.length - 1 ? LANE_ROOM : kerb - own.halfWidth - 0.25 - here;
  let best = { target: clamp(car.shift, Math.min(inside, car.shift), Math.max(outside, car.shift)), gap: 0 };
  const consider = (target: number): boolean => {
    const gap = free(target);
    if (gap > best.gap + 1) best = { target, gap };
    return gap === Infinity;
  };
  if (consider(0)) return best;
  if (consider(car.shift)) return best;
  for (let off = 0.4; off < Math.max(-inside, outside) + 0.4; off += 0.4) {
    if (off <= outside && consider(off)) return best;
    if (-off >= inside && consider(-off)) return best;
  }
  if (car.turn) return { ...best, gap: best.gap - STAND_OFF / 3 };
  for (const lane of [car.lane - 1, car.lane + 1]) {
    const at = offsets[lane];
    if (at === undefined || free(at - here) < best.gap + 12) continue;
    if (changeLane(car, lane, offsets, lanes)) return { target: 0, gap: Infinity };
  }
  if (car.lane === 0 && car.waited > OVER_AFTER && nothingComing(car, road, lanes)) {
    for (let off = inside - 0.4; off > -here * 2 - 1; off -= 0.4) if (consider(off)) return best;
  }
  // No way by: wait well back, with room for whoever is working there, or to pull out over the line later.
  const back = near.some((o) => o.police) ? STAND_OFF : car.lane === 0 ? PULL_OUT : 2;
  return { target: car.v < 2 ? car.shift : best.target, gap: best.gap - back };
}

/** Whether the other side of the road is free for long enough to go round something on this one. */
function nothingComing(car: Car, road: Road, lanes: Map<string, Car[]>): boolean {
  const oncoming = lanes.get(`${car.road}:${-car.dir}:0`) ?? [];
  return !oncoming.some((o) => {
    const ahead = road.path.length - o.s - car.s;
    return ahead > -8 && ahead < 40 + o.v * 6;
  });
}

/** The most a driver does past flashing lights and stopped cars, less the closer it goes by; Infinity with none near. */
export function pastScene(car: Car, near: readonly Obstacle[]): number {
  const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
  let limit = Infinity;
  for (const o of near) {
    const dx = o.x - car.x, dz = o.z - car.z;
    const ahead = dx * sin - dz * cos, aside = Math.abs(dx * cos + dz * sin);
    if (ahead < -4 || aside > 14) continue;
    const slow = PAST_SCENE + Math.max(0, aside - 4) * 1.5;
    limit = Math.min(limit, Math.sqrt(slow * slow + 2 * 2.4 * Math.max(0, ahead - 10)));
  }
  return limit;
}

/** Whether there is space for the car on the far side of the junction, so it will not be left standing in the middle. */
export function roomBeyond(car: Car, lanes: Map<string, Car[]>): boolean {
  if (!car.plan) return true;
  const last = lanes.get(`${car.plan.road}:${car.plan.dir}:${car.plan.lane}`)?.[0];
  if (!last || last.v > 2) return true;
  const node = town().nodes[endNode(town().roads[car.road]!, car.dir)]!;
  return last.s - node.radius > bodies[last.vehicle.kind]!.halfLength + bodies[car.vehicle.kind]!.halfLength * 2 + 2;
}

/** The gap to whoever a turning car would run into: on the road it comes out on, or crossing its way and further round. */
export function meetInJunction(car: Car, turning: readonly Car[], lanes: Map<string, Car[]>): { gap: number; speed: number } {
  const turn = car.turn!;
  const own = bodies[car.vehicle.kind]!;
  const left = turn.path.length - car.s;
  let found = { gap: Infinity, speed: 0 };
  const last = lanes.get(`${turn.road}:${turn.dir}:${turn.lane}`)?.find((o) => o !== car);
  if (last) {
    const setback = turn.road === car.road ? 14 : town().nodes[turn.node]!.radius;
    found = { gap: left + last.s - setback - own.halfLength - bodies[last.vehicle.kind]!.halfLength, speed: last.v };
  }
  // Stood here too long, each waiting for the other: someone has to go, though not through anyone.
  const patient = car.waited <= GIVE_UP;
  let way: Step[] | null = null;
  for (const o of turning) {
    if (o === car || !o.turn || o.turn.node !== turn.node) continue;
    const theirs = o.turn.path.length - o.s;
    if (theirs > left || (theirs === left && o.vehicle.id > car.vehicle.id)) continue;
    const body = bodies[o.vehicle.kind]!;
    const shape = (seconds: number): Shape => {
      const p = sampleAt(o.turn!.path, o.s + o.v * seconds);
      return { x: p.x - p.tz * o.shift, z: p.z + p.tx * o.shift, heading: Math.atan2(p.tx, -p.tz), halfLength: body.halfLength, halfWidth: body.halfWidth };
    };
    way ??= wayOf(car, town().roads[car.road]!, Math.min(left + 3, 24));
    if (way.length === 0) break;
    const gap = clearFor(way, car.shift, car.shift, own, patient && o.v > 1 ? [shape(0), shape(0.6), shape(1.2)] : [shape(0)], patient ? 0.3 : 0.1) - (patient ? 1 : 0.3);
    if (gap < found.gap) found = { gap: Math.max(0, gap), speed: o.turn.approach === turn.approach ? o.v : 0 };
  }
  return found;
}

/** Moves a car into the next lane if there is room beside, without shifting where it is now. */
function changeLane(car: Car, lane: number, offsets: readonly number[], lanes: Map<string, Car[]>): boolean {
  const key = (n: number) => `${car.road}:${car.dir}:${n}`;
  // Not on the step it came out of a junction, when it is not in this list yet, nor while still changing.
  if (car.leaving >= 0 || !lanes.get(key(car.lane))?.includes(car)) return false;
  const into = lanes.get(key(lane)) ?? lanes.set(key(lane), []).get(key(lane))!;
  if (into.some((o) => o.s - car.s < BESIDE.ahead && car.s - o.s < BESIDE.behind + Math.max(0, o.v - car.v) * 2)) return false;
  car.leaving = car.lane;
  car.shift += offsets[car.lane]! - offsets[lane]!;
  car.lane = lane;
  car.next = null;
  // The way out of the junction ahead follows the lane it arrives in.
  if (car.plan && !car.plan.left) car.plan = { ...car.plan, lane: Math.min(lane, PROFILES[town().roads[car.plan.road]!.cls].lanes.length - 1) };
  const at = into.findIndex((o) => o.s > car.s);
  into.splice(at < 0 ? into.length : at, 0, car);
  return true;
}
