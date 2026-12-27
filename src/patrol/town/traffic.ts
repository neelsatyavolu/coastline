/**
 * Town traffic: cars follow lanes along the road graph and turn through junctions on
 * smooth paths. Side streets yield to main roads and main roads to the highway.
 * Drivers pull over for police behind them, brake and dodge anything coming the
 * wrong way down their lanes, and lean on the horn when cut up.
 */
import { PATROL } from '../../car/catalog/patrol';
import type { CarSpec } from '../../car/catalog/types';
import { speedOf, type CarState } from '../../car/physics';
import { approach, clamp, wrapAngle } from '../../core/math';
import { randomStream } from '../../core/noise';
import { bump } from '../../net/contact';
import { createRandom, createVehicle } from '../../traffic/sim/spawn';
import type { TrafficLevel, Vehicle } from '../../traffic/sim/state';
import type { Hit, Traffic } from '../../traffic/sim/traffic';
import { VEHICLES, specOf } from '../../traffic/specs';
import { isPolice } from '../../car/catalog';
import { clearanceAt, nearestRoad } from './ground';
import { PROFILES, town, type Road, type RoadClass } from './layout';
import { bezier3, makePath, sampleAt, type Path, type Sample } from './path';
import { clearFor, reaches, STRIDE, type Shape, type Step } from './sight';
import { phases, signal, signalClock } from './signals';

const REACH = 620;
const kinds = (ids: string[]) => ids.map((id) => VEHICLES.findIndex((v) => v.id === id)).filter((i) => i >= 0);
const KINDS: Record<RoadClass, number[]> = {
  highway: kinds(['coupe', 'sedan', 'suv', 'sedan', 'pickup', 'jesko', '765lt', 'nevera', 'concept', 'hatchback']),
  arterial: kinds(['sedan', 'hatchback', 'suv', 'sedan', 'coupe', 'pickup', 'concept']),
  local: kinds(['hatchback', 'suv', 'suv', 'pickup', 'sedan']),
};
/** Metres of lane per car. */
const SPACING: Record<'light' | 'busy', Record<RoadClass, number>> = {
  busy: { highway: 55, arterial: 70, local: 240 },
  light: { highway: 90, arterial: 115, local: 420 },
};
/** Seconds ahead of a siren that junctions are cleared, the cosine of the cone it clears them in,
 * and the braking a driver accepts to stop at the line for it, m/s². */
const SIREN_LEAD = 6;
const SIREN_CONE = 0.93;
const SIREN_STOP = 6;
/** How far back from a junction cleared for sirens the waiting traffic pulls over, m. */
const SIREN_ASIDE = 150;
/** Slow enough to pull aside in the queue, m/s. */
const ASIDE_SPEED = 8;
/** Fastest a car's body turns off its lane to move across, rad/s. */
const LEAN_RATE = 1.2;
// Only collision dimensions, inertia and mass are read by bump.
const bodies: CarSpec[] = VEHICLES.map(({ width, length, mass }) => ({
  ...PATROL.spec, mass, halfLength: length / 2, halfWidth: width / 2,
  bodyAhead: 0, yawInertia: mass * (length ** 2 + width ** 2) / 15,
}));

type Dir = 1 | -1;
interface Turn { path: Path; node: number; approach: string; road: number; dir: Dir; lane: number; speed: number }
interface Plan { road: number; dir: Dir; lane: number; left: boolean }
/** How a driver means to get by something standing in the way: how far across, and how far there is until it. */
interface Round { target: number; gap: number }
interface Car {
  vehicle: Vehicle;
  road: number; dir: Dir; lane: number;
  /** Distance travelled along the lane, or along the turn path while turning. */
  s: number;
  turn: Turn | null;
  plan: Plan | null;
  v: number; cruise: number;
  shift: number; shiftV: number;
  /** The lane it is still moving out of, or -1. */
  leaving: number;
  /** Seconds left of pulling over. */
  hold: number;
  headOn: boolean;
  stuck: number;
  honked: number;
  x: number; z: number; heading: number;
  /** Angle the body is turned off the lane while it moves across, radians. */
  lean: number;
  /** The turn it will make at the end of its lane, once it has looked that far. */
  next: Turn | null;
  round: Round | null;
  /** When it looks again. */
  look: number;
  /** Seconds it has stood in front of something, or in a junction. */
  waited: number;
}
interface Obstacle {
  x: number; z: number; vx: number; vz: number; halfLength: number; halfWidth: number;
  heading: number; police: boolean; player: boolean; id: number;
  /** Standing, or as good as. */
  still: boolean;
}
interface Approach { rank: number; eta: number; approach: string; road: number; left: boolean; moving: boolean }
interface NodeState { holder: string | null; inside: number; since: number }

const scratch: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

/** Where a lane is at a distance along it, and which way it points. */
function lanePoint(road: Road, dir: Dir, s: number, offset: number) {
  const p = sampleAt(road.path, dir > 0 ? s : road.path.length - s, scratch);
  const tx = p.tx * dir, tz = p.tz * dir;
  return { x: p.x - tz * offset, z: p.z + tx * offset, tx, tz };
}

const endNode = (road: Road, dir: Dir) => dir > 0 ? road.to : road.from;

/** Drift and scrub speed after impact. Keep the wreck where it stopped until it leaves the scene. */
function skid(car: Vehicle, dt: number): Vehicle {
  const yaw = wrapAngle(car.yaw + car.yawRate * dt);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const u = car.u + (car.v * sin + car.vu * cos) * dt;
  const s = car.s + (car.v * cos - car.vu * sin) * dt;
  if (clearanceAt(u, -s) < specOf(car.kind).width / 2) return { ...car, v: 0, vu: 0, yawRate: 0, horn: undefined };
  return { ...car, s, u, yaw, wheel: car.wheel + car.v * dt, v: approach(car.v, 0, 7 * dt), horn: undefined,
    vu: approach(car.vu, 0, 6 * dt), yawRate: approach(car.yawRate, 0, 2 * dt), stun: Math.max(0.5, car.stun) };
}

/** A driver hit no harder than this carries on once the car has stood for a while, m/s and s. */
const NUDGE = 9;
const SHAKEN = 3;
/** Most a knocked car can be turned off its lane and still drive off, radians. */
const ASKEW = 0.7;
/** The room drivers want beside them to change lane, m. */
const BESIDE = { ahead: 11, behind: 14 };
/** Slower than this something in the road is as good as parked, m/s. */
const STILL = 3;
/** How far off drivers look for a way round what stands ahead, m, and how often, s. */
const LOOK = 75;
const LOOK_EVERY = 0.12;
/** Room left beside it, and how far off its line a car goes inside its own lane or in a turn, m. */
const BERTH = 0.35;
const LANE_ROOM = 1.2;
const TURN_ROOM = 2.4;
/** How far back from the police at work a blocked driver waits, m, and for how long before going over the line, s. */
const STAND_OFF = 7;
const OVER_AFTER = 3;
/** The pace past them, m/s. */
const PAST_SCENE = 8;
/** Seconds off that oncoming traffic must be for a left turn, and that two cars wait for each other in a junction. */
const LEFT_GAP = 3.2;
const GIVE_UP = 5;

/** Nobody pulls out or changes lane with a chase this close, m. */
const CHASE_NEAR = 160;

/** Traffic this close to a cruiser put back on the road makes way for it, m. */
const ROOM_TO_LAND = 14;

export function createTownTraffic(seed = 20261127, initial: TrafficLevel = 'light'): Traffic {
  const t = town();
  const random = randomStream(seed);
  const rolls = createRandom(seed ^ 0x5a5a5a);
  let level = initial;
  let watching = false;
  let cars: Car[] = [];
  let wrecks: Vehicle[] = [];
  /** For each struck car: the hardest knock it took, and how long it has stood since. */
  const knocks = new Map<number, { worst: number; still: number }>();
  let visible: Vehicle[] = [];
  let nextId = 1;
  let now = 0, refill = 0, filled = false;
  let fixed = false, parked = false;
  const nodes = new Map<number, NodeState>();
  const nodeState = (id: number) => {
    let n = nodes.get(id);
    if (!n) nodes.set(id, n = { holder: null, inside: 0, since: 0 });
    return n;
  };

  function plan(road: Road, dir: Dir, lane: number): Plan {
    const nodeId = endNode(road, dir);
    const node = t.nodes[nodeId]!;
    const inLane = lanePoint(road, dir, road.path.length, 0);
    const inHeading = Math.atan2(inLane.tx, -inLane.tz);
    if (node.roads.length === 1) return { road: road.id, dir: (-dir) as Dir, lane: 0, left: false };
    const options = node.roads.filter((r) => r !== road.id).map((r) => {
      const next = t.roads[r]!;
      const d: Dir = next.from === nodeId ? 1 : -1;
      const out = lanePoint(next, d, 0, 0);
      const turn = wrapAngle(Math.atan2(out.tx, -out.tz) - inHeading);
      const dead = t.nodes[endNode(next, d)]!.roads.length === 1;
      const weight = (1.2 + Math.cos(turn)) * (next.cls === road.cls ? 1.6 : 1) * (dead ? 0.35 : 1);
      return { r, d, turn, weight };
    });
    let pick = random() * options.reduce((a, o) => a + o.weight, 0);
    const choice = options.find((o) => (pick -= o.weight) <= 0) ?? options[0]!;
    const count = PROFILES[t.roads[choice.r]!.cls].lanes.length;
    const exit = choice.turn > 0.5 ? count - 1 : choice.turn < -0.5 ? 0 : Math.min(lane, count - 1);
    return { road: choice.r, dir: choice.d, lane: exit, left: choice.turn < -0.5 };
  }

  function turnFor(car: Car, road: Road): Turn {
    const next = t.roads[car.plan!.road]!;
    const nodeId = endNode(road, car.dir);
    const node = t.nodes[nodeId]!;
    const uTurn = next.id === road.id;
    const setback = uTurn ? 14 : node.radius;
    const a = lanePoint(road, car.dir, road.path.length - setback, PROFILES[road.cls].lanes[car.lane]!);
    const ax = a.x, az = a.z, atx = a.tx, atz = a.tz;
    const b = lanePoint(next, car.plan!.dir, setback, PROFILES[next.cls].lanes[car.plan!.lane]!);
    const span = Math.hypot(b.x - ax, b.z - az);
    const c = uTurn ? 17 : span * 0.42;
    const path = makePath(bezier3(ax, az, ax + atx * c, az + atz * c, b.x - b.tx * c, b.z - b.tz * c, b.x, b.z, 1.5));
    const angle = Math.abs(wrapAngle(Math.atan2(b.tx, -b.tz) - Math.atan2(atx, -atz)));
    const radius = angle < 0.2 ? 200 : Math.max(5, span / (2 * Math.sin(Math.min(angle, 3) / 2)));
    return { path, node: nodeId, approach: `${road.id}:${car.dir}`, road: next.id, dir: car.plan!.dir, lane: car.plan!.lane,
      speed: Math.min(PROFILES[next.cls].speed, Math.sqrt(3.6 * radius)) };
  }

  function spawnAt(road: Road, dir: Dir, lane: number, s: number): Car {
    const choices = KINDS[road.cls];
    const kind = choices[Math.floor(random() * choices.length)]!;
    const base = createVehicle(nextId++, 1, 0, rolls, [], kind);
    const cruise = PROFILES[road.cls].speed * (0.86 + 0.24 * random());
    const car: Car = { vehicle: { ...base, cruise, lane: Math.min(lane, 2) as 0 | 1 | 2 }, road: road.id, dir, lane, s, turn: null,
      plan: null, v: cruise * 0.92, cruise, shift: 0, shiftV: 0, leaving: -1, hold: 0, headOn: false, stuck: 0, honked: 0, x: 0, z: 0, heading: 0, lean: 0,
      next: null, round: null, look: 0, waited: 0 };
    car.plan = plan(road, dir, lane);
    pose(car, 0);
    return car;
  }

  function pose(car: Car, dt: number) {
    let x: number, z: number, tx: number, tz: number;
    if (car.turn) {
      const p = sampleAt(car.turn.path, car.s, scratch);
      ({ x, z, tx, tz } = p);
    } else {
      const road = t.roads[car.road]!;
      ({ x, z, tx, tz } = lanePoint(road, car.dir, car.s, PROFILES[road.cls].lanes[car.lane]!));
    }
    x += -tz * car.shift;
    z += tx * car.shift;
    // Turned towards where it is moving across, at a rate a steering wheel can manage: a car
    // shuffling at a standstill must not swing its body round from one step to the next.
    const lean = Math.atan2(car.shiftV, Math.max(2, car.v));
    car.lean = dt > 0 ? approach(car.lean, lean, LEAN_RATE * dt) : lean;
    const heading = Math.atan2(tx, -tz) + car.lean;
    const yawRate = dt > 0 ? wrapAngle(heading - car.heading) / dt : 0;
    car.x = x; car.z = z; car.heading = heading;
    return yawRate;
  }

  function populate(cop: CarState, first: boolean) {
    if (level === 'off' && !watching) { cars = []; return; }
    const spacing = SPACING[level === 'busy' || watching ? 'busy' : 'light'];
    const near = first ? 90 : 300;
    cars = cars.filter((c) => (c.x - cop.x) ** 2 + (c.z - cop.z) ** 2 < (REACH + 90) ** 2);
    wrecks = wrecks.filter((w) => (w.u - cop.x) ** 2 + (-w.s - cop.z) ** 2 < (REACH + 200) ** 2);
    const standing = new Set(wrecks.map((w) => w.id));
    for (const id of knocks.keys()) if (!standing.has(id)) knocks.delete(id);
    const occupied = new Map<string, number[]>();
    for (const c of cars) if (!c.turn) {
      const key = `${c.road}:${c.dir}:${c.lane}`;
      (occupied.get(key) ?? occupied.set(key, []).get(key)!).push(c.s);
    }
    // Every spot a car could be, spaced as the level asks; keep at most that many cars in range.
    const spots: { road: Road; dir: Dir; lane: number; s: number; key: string }[] = [];
    let target = 0;
    for (const road of t.roads) {
      const p = road.path.points;
      const mx = (p[0]! + p[p.length - 2]!) / 2, mz = (p[1]! + p[p.length - 1]!) / 2;
      if (Math.hypot(mx - cop.x, mz - cop.z) > REACH + road.path.length / 2) continue;
      const prof = PROFILES[road.cls];
      const gap = spacing[road.cls];
      for (const dir of [1, -1] as const) {
        for (let lane = 0; lane < prof.lanes.length; lane++) {
          for (let s = 20 + random() * gap; s < road.path.length - 20; s += gap * (0.7 + random() * 0.6)) {
            const at = lanePoint(road, dir, s, prof.lanes[lane]!);
            const d = Math.hypot(at.x - cop.x, at.z - cop.z);
            if (d > REACH) continue;
            target++;
            if (d >= near) spots.push({ road, dir, lane, s, key: `${road.id}:${dir}:${lane}` });
          }
        }
      }
    }
    let budget = first ? 500 : 10;
    while (spots.length && budget > 0 && cars.length < target) {
      const spot = spots.splice(Math.floor(random() * spots.length), 1)[0]!;
      const taken = occupied.get(spot.key) ?? [];
      if (taken.some((o) => Math.abs(o - spot.s) < spacing[spot.road.cls] * 0.6)) continue;
      taken.push(spot.s);
      occupied.set(spot.key, taken);
      cars.push(spawnAt(spot.road, spot.dir, spot.lane, spot.s));
      budget--;
    }
  }

  function obstaclesFor(cop: CarState | null, spec: CarSpec | null, others: readonly Vehicle[]): Obstacle[] {
    const list: Obstacle[] = [];
    if (cop && spec) {
      const sin = Math.sin(cop.heading), cos = Math.cos(cop.heading);
      list.push({ x: cop.x, z: cop.z, vx: sin * cop.vf + cos * cop.vr, vz: -cos * cop.vf + sin * cop.vr,
        halfLength: spec.halfLength, halfWidth: spec.halfWidth, heading: cop.heading, still: speedOf(cop) < STILL, police: isPolice(spec.id) && !watching, player: true, id: 0 });
    }
    for (const v of [...others, ...wrecks]) {
      const h = v.yaw + (v.dir < 0 ? Math.PI : 0);
      const body = bodies[v.kind]!;
      list.push({ x: v.u, z: -v.s, vx: Math.sin(h) * v.v + Math.cos(h) * v.vu, vz: -Math.cos(h) * v.v + Math.sin(h) * v.vu,
        halfLength: body.halfLength, halfWidth: body.halfWidth, heading: h, still: Math.hypot(v.v, v.vu) < STILL, police: v.id === -2, player: v.id < 0 || v.id === (others[0]?.id ?? NaN), id: v.id });
    }
    return list;
  }

  function advance(cop: CarState, spec: CarSpec, dt: number, others: readonly Vehicle[]) {
    const obstacles = obstaclesFor(cop, spec, others);
    // Lanes and who is approaching each junction, for following and right of way.
    const lanes = new Map<string, Car[]>();
    const approaching = new Map<number, Approach[]>();
    const standing = obstacles.filter((o) => o.still);
    for (const c of cars) {
      if (c.turn) continue;
      const key = `${c.road}:${c.dir}:${c.lane}`;
      (lanes.get(key) ?? lanes.set(key, []).get(key)!).push(c);
      // Until it is out of its old lane, whoever is behind it there still has to follow it.
      if (Math.abs(c.shift) < 1.2) c.leaving = -1;
      if (c.leaving >= 0) {
        const old = `${c.road}:${c.dir}:${c.leaving}`;
        (lanes.get(old) ?? lanes.set(old, []).get(old)!).push(c);
      }
      const road = t.roads[c.road]!;
      const node = endNode(road, c.dir);
      const toStop = road.path.length - t.nodes[node]!.radius - c.s;
      if (toStop < 90) {
        (approaching.get(node) ?? approaching.set(node, []).get(node)!).push({
          rank: PROFILES[road.cls].rank, eta: toStop / Math.max(1, c.v), approach: `${c.road}:${c.dir}`,
          road: c.road, left: !!c.plan?.left, moving: c.v > 1 });
      }
    }
    for (const list of lanes.values()) list.sort((a, b) => a.s - b.s);
    const cleared = sirenJunctions(obstacles);
    const turning = cars.filter((c) => c.turn);
    // Who is inside each junction right now, counted fresh so a car that vanished mid-turn frees it.
    for (const state of nodes.values()) state.inside = 0;
    for (const c of turning) {
      const state = nodeState(c.turn!.node);
      if (state.inside === 0 || state.holder !== c.turn!.approach) {
        if (state.holder !== c.turn!.approach) state.since = now;
        state.holder = c.turn!.approach;
      }
      state.inside++;
    }
    for (const state of nodes.values()) if (state.inside === 0) state.holder = null;

    for (const car of cars) {
      const road = t.roads[car.road]!;
      const prof = PROFILES[road.cls];
      const body = bodies[car.vehicle.kind]!;
      let gap = Infinity, leadSpeed = car.cruise, limit = Infinity;
      let target = 0;
      let horn = 0;
      let aside = false;
      car.honked = Math.max(0, car.honked - dt);
      car.hold = Math.max(0, car.hold - dt);
      car.headOn = false;

      if (!car.turn) {
        const nodeId = endNode(road, car.dir);
        const node = t.nodes[nodeId]!;
        const uTurn = car.plan?.road === road.id;
        const stop = road.path.length - (uTurn ? 14 : node.radius);
        const list = lanes.get(`${car.road}:${car.dir}:${car.lane}`)!;
        const i = list.indexOf(car);
        const lead = list[i + 1];
        if (lead) {
          gap = lead.s - car.s - body.halfLength - bodies[lead.vehicle.kind]!.halfLength;
          leadSpeed = lead.v;
        } else {
          // Whoever is ahead in the junction or just past it.
          for (const o of turning) {
            if (!o.turn || o.turn.approach !== `${car.road}:${car.dir}`) continue;
            const g = stop - car.s + o.s - 6;
            if (g < gap) { gap = g; leadSpeed = o.v; }
          }
          if (car.plan && !uTurn) {
            const next = lanes.get(`${car.plan.road}:${car.plan.dir}:${car.plan.lane}`);
            if (next?.length) {
              const g = stop - car.s + 20 + next[0]!.s - node.radius - 6;
              if (g < gap) { gap = g; leadSpeed = next[0]!.v; }
            }
          }
        }
        // Right of way at the stop line.
        const toStop = stop - car.s;
        // With sirens closing on the junction, everyone not already committed waits at the line.
        const yielding = cleared.has(nodeId) && toStop > car.v * car.v / (2 * SIREN_STOP) + 1;
        // Waiting for the sirens on a divided road, they pull over to the side and leave the inside
        // lane open: once slowed into the queue, so nothing swerves across at speed in front of the
        // chase. A two-lane road is too narrow for that; the chase goes round them there.
        aside = road.cls === 'highway' && cleared.has(nodeId) && toStop < SIREN_ASIDE && car.v < ASIDE_SPEED;
        if (toStop < Math.max(14, car.v * car.v / 4 + 6) && node.roads.length > 2
          && (yielding || !mayEnter(car, road, nodeId, approaching, toStop) || !roomBeyond(car, lanes))) {
          if (toStop - 1 < gap) { gap = Math.max(0, toStop - 1); leadSpeed = 0; }
        }
        if (car.plan) {
          const turnSpeed = uTurn ? 5 : node.roads.length > 2 ? Math.min(car.cruise, 9 + 0.3 * node.radius) : car.cruise;
          limit = Math.min(limit, Math.sqrt(turnSpeed ** 2 + 2 * 2.4 * Math.max(0, toStop)));
        }
      } else {
        limit = Math.min(limit, car.turn.speed);
        const met = meetInJunction(car, turning, lanes);
        if (met.gap < gap) { gap = met.gap; leadSpeed = met.speed; }
      }

      // What stands on the way ahead, and how to get by.
      const near = standing.filter((o) => (o.x - car.x) ** 2 + (o.z - car.z) ** 2 < LOOK * LOOK);
      if (near.length === 0) car.round = null;
      else {
        if (now >= car.look) {
          car.look = now + LOOK_EVERY;
          car.round = wayRound(car, road, near, lanes);
        } else if (car.round) car.round.gap -= car.v * dt;
        limit = Math.min(limit, pastScene(car, near));
        if (car.round && car.round.gap < gap) { gap = Math.max(0, car.round.gap); leadSpeed = 0; }
      }
      car.waited = car.v < 0.5 && (car.turn || (car.round && car.round.gap < 20)) ? car.waited + dt : car.v > 3 ? 0 : car.waited;

      // Everything not on the lanes: the cruiser, the suspect, backup and wrecks.
      const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
      const at = (car.turn ? 0 : prof.lanes[car.lane]!) + car.shift;
      let meet = Infinity;
      for (const o of obstacles) {
        if (o.still) continue;
        const dx = o.x - car.x, dz = o.z - car.z;
        if (dx * dx + dz * dz > 240 * 240) continue;
        const ahead = dx * sin - dz * cos;
        const lateral = dx * cos + dz * sin;
        const along = o.vx * sin - o.vz * cos;
        const across = o.vx * cos + o.vz * sin;
        const size = reaches(o.halfLength, o.halfWidth, o.heading - car.heading);
        const room = body.halfWidth + size.across + 0.7;
        const fromCentre = at + lateral;
        // Police, and the suspect running from them, coming up behind: move over to the right and slow right down.
        const chase = o.police || (o.player && o.id !== 0);
        if (chase && ahead < -4 && ahead > -150 && along > car.v + 2 && Math.abs(fromCentre) < prof.walk + 2 && !car.turn) {
          car.hold = 2.5;
        }
        // The cruiser or suspect cutting across: stop short of where it will cross, unless already through first.
        // A car already turning in the junction carries on out of it: stopped there, it blocks the way it yields.
        if (o.player && !car.turn && Math.abs(across) > 4 && Math.abs(lateral) > 1) {
          const rx = o.vx - sin * car.v, rz = o.vz + cos * car.v;
          const tc = -(dx * rx + dz * rz) / (rx * rx + rz * rz);
          const mx = dx + rx * tc, mz = dz + rz * tc;
          const reach = body.halfLength + o.halfLength + 1;
          if (tc > 0 && tc < 3.5 && mx * mx + mz * mz < reach * reach) {
            const crossAt = ahead + along * tc;
            const arrives = Math.max(0, Math.abs(lateral) - room) / Math.abs(across);
            const clears = (crossAt + body.halfLength + o.halfWidth + 1) / Math.max(1, car.v);
            if (crossAt > 0 && clears > arrives - 0.4) {
              limit = Math.min(limit, Math.sqrt(2 * 7 * Math.max(0, crossAt - body.halfLength - o.halfWidth - 2.5)));
              if (car.honked === 0 && crossAt < 60) horn = 0.7;
            }
          }
        }
        if (ahead <= 0) continue;
        const closing = car.v - along;
        // Anything coming the wrong way down these lanes, the player and suspect included.
        if (!car.turn && along < -6 && ahead < 230 && closing > 0) {
          const t2 = Math.min(3, ahead / closing);
          const predicted = fromCentre + clamp(across * t2, -8, 8);
          if (predicted > -1.5 && predicted < prof.kerb + 1.5 && ahead < meet) {
            meet = ahead;
            car.headOn = true;
            car.hold = Math.max(car.hold, 1.5);
            limit = Math.min(limit, Math.sqrt(16 * Math.max(0, ahead - 30)));
            // Pass on whichever side has room: off to the right unless it is already near the kerb.
            target = predicted > prof.kerb * 0.55 ? predicted - room - 0.4 - prof.lanes[car.lane]!
              : clamp(Math.max(at, predicted + room + 0.4), at, prof.walk - 1) - prof.lanes[car.lane]!;
            if (car.honked === 0 && ahead < 150) horn = 1.1;
          }
        }
        // Squeeze past something parked half in the lane.
        if (!car.headOn && car.hold === 0 && Math.abs(along) < 3 && ahead < 70 && Math.abs(lateral) > 0.5
          && Math.abs(lateral) < room + 1) {
          target = -Math.sign(lateral) * Math.min(1.6, room + 0.2 - Math.abs(lateral));
        }
        // Something stopped only needs to be cleared; a moving car gets a proper margin.
        const touching = body.halfWidth + size.across + (Math.abs(along) < 3 ? 0.15 : 0.7);
        if (Math.abs(lateral) < touching && ahead < 160) {
          const g = ahead - body.halfLength - size.along;
          if (g < gap) { gap = g; leadSpeed = along; }
        }
      }
      if (!car.headOn && (car.hold > 0 || aside) && !car.turn) {
        const count = prof.lanes.length;
        target = Math.max(0, prof.pullOver - body.halfWidth - 0.3 - (count - 1 - car.lane) * 2.35 - prof.lanes[car.lane]!);
      }

      if (car.round && !car.headOn && (car.round.target !== 0 || car.hold === 0)) target = car.round.target;

      // Intelligent-driver following, with the pull-over pace when yielding.
      const desired = car.hold > 0 && !car.headOn ? car.cruise * 0.4 : car.cruise;
      const dv = car.v - leadSpeed;
      const needed = 2.5 + car.v * 1.1 + car.v * dv / (2 * Math.sqrt(1.6 * 2.6));
      let accel = 1.6 * (1 - (car.v / Math.max(1, desired)) ** 4 - (Math.max(0, needed) / Math.max(0.5, gap)) ** 2);
      if (car.v > limit) accel = Math.min(accel, -Math.min(8, (car.v - limit) * 3));
      accel = clamp(accel, -8.5, 1.8);
      if (accel < -5.5 && gap < 40 && car.honked === 0 && obstacles.some((o) => o.player)) horn = Math.max(horn, 0.6);
      car.v = Math.max(0, car.v + accel * dt);

      // Ease sideways towards the target, faster when something is coming head-on.
      const returning = target === 0 && car.hold === 0;
      const maxSide = car.headOn ? 4.2 : returning ? 1.3 : 2.4;
      car.shiftV = clamp((target - car.shift) * 1.8, -maxSide, maxSide) * Math.min(1, car.v / 3 + 0.2);
      car.shift += car.shiftV * dt;

      // Along the lane, into the junction, and out onto the next street.
      car.s += car.v * dt;
      if (!car.turn) {
        const node = t.nodes[endNode(road, car.dir)]!;
        const uTurn = car.plan?.road === road.id;
        const stop = road.path.length - (uTurn ? 14 : node.radius);
        if (car.s >= stop && car.plan) {
          car.turn = car.next ?? turnFor(car, road);
          car.s -= stop;
          const state = nodeState(car.turn.node);
          if (!phases(car.turn.node)) {
            if (state.holder !== car.turn.approach) { state.holder = car.turn.approach; state.since = now; }
            state.inside++;
          }
        }
      }
      if (car.turn && car.s >= car.turn.path.length) {
        const turn = car.turn;
        const next = t.roads[turn.road]!;
        const setback = turn.road === car.road ? 14 : t.nodes[turn.node]!.radius;
        car.s = setback + car.s - turn.path.length;
        car.leaving = -1;
        car.road = turn.road; car.dir = turn.dir; car.lane = turn.lane;
        car.turn = car.next = null;
        car.look = 0;
        car.plan = plan(next, car.dir, car.lane);
      }
      const yawRate = pose(car, dt);
      if (horn) car.honked = 8;
      car.vehicle = {
        ...car.vehicle, u: car.x, s: -car.z, dir: 1, yaw: car.heading, v: car.v, vu: 0, yawRate,
        accel, wheel: car.vehicle.wheel + car.v * dt, lane: Math.min(car.lane, 2) as 0 | 1 | 2,
        horn: horn || undefined,
      };
    }
  }

  /**
   * Junctions a siren is closing on: the cruiser, the suspect it is chasing and backup each
   * clear the ones up the road ahead of them, the way drivers stop at the line for sirens.
   */
  function sirenJunctions(obstacles: readonly Obstacle[]): Set<number> {
    const found = new Set<number>();
    if (watching) return found;
    for (const o of obstacles) {
      if (!o.police && !(o.player && o.id !== 0)) continue;
      const speed = Math.hypot(o.vx, o.vz);
      if (speed < 4) continue;
      const reach = SIREN_LEAD * speed + 30;
      for (const node of t.nodes) {
        if (node.roads.length < 3) continue;
        const dx = node.x - o.x, dz = node.z - o.z;
        const d = Math.hypot(dx, dz);
        if (d > reach) continue;
        // Up the road it is driving down, or already at the junction.
        if (d < node.radius + 6 || (dx * o.vx + dz * o.vz) / (d * speed) > SIREN_CONE) found.add(node.id);
      }
    }
    return found;
  }

  const chaseNear = (x: number, z: number, obstacles: readonly Obstacle[]): boolean =>
    obstacles.some((o) => (o.police || o.player) && Math.hypot(o.vx, o.vz) > 4 && Math.hypot(o.x - x, o.z - z) < CHASE_NEAR);

  /** The spots the car will drive through next: down its lane, round the corner and on. */
  function wayOf(car: Car, road: Road, reach: number): Step[] {
    const way: Step[] = [];
    let { s } = car;
    let turn = car.turn;
    if (!turn) {
      const stop = road.path.length - (car.plan?.road === road.id ? 14 : t.nodes[endNode(road, car.dir)]!.radius);
      const offset = PROFILES[road.cls].lanes[car.lane]!;
      for (; s < stop && way.length * STRIDE < reach; s += STRIDE) way.push(lanePoint(road, car.dir, s, offset));
      if (way.length * STRIDE >= reach || !car.plan) return way;
      turn = car.next ??= turnFor(car, road);
      s = Math.max(0, s - stop);
    }
    for (; s < turn.path.length && way.length * STRIDE < reach; s += STRIDE) way.push({ ...sampleAt(turn.path, s, scratch) });
    const next = t.roads[turn.road]!;
    const offset = PROFILES[next.cls].lanes[turn.lane]!;
    s = (turn.road === car.road ? 14 : t.nodes[turn.node]!.radius) + s - turn.path.length;
    for (; s < next.path.length && way.length * STRIDE < reach; s += STRIDE) way.push(lanePoint(next, turn.dir, s, offset));
    return way;
  }

  /** How to get by whatever stands ahead: across its own lane, in the next one, or over the line once nothing is coming. */
  function wayRound(car: Car, road: Road, near: readonly Obstacle[], lanes: Map<string, Car[]>): Round | null {
    const own = bodies[car.vehicle.kind]!;
    const way = wayOf(car, road, clamp(car.v * car.v / 5 + 28, 34, LOOK));
    if (way.length === 0) return null;
    const free = (target: number) => clearFor(way, car.shift, target, own, near, BERTH);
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
    // No way by: wait well back, with room for whoever is working there.
    return { target: car.v < 2 ? car.shift : best.target, gap: best.gap - (near.some((o) => o.police) ? STAND_OFF : 2) };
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
  function pastScene(car: Car, near: readonly Obstacle[]): number {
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
  function roomBeyond(car: Car, lanes: Map<string, Car[]>): boolean {
    if (!car.plan) return true;
    const last = lanes.get(`${car.plan.road}:${car.plan.dir}:${car.plan.lane}`)?.[0];
    if (!last || last.v > 2) return true;
    const node = t.nodes[endNode(t.roads[car.road]!, car.dir)]!;
    return last.s - node.radius > bodies[last.vehicle.kind]!.halfLength + bodies[car.vehicle.kind]!.halfLength * 2 + 2;
  }

  /** The gap to whoever a turning car would run into: on the road it comes out on, or crossing its way and further round. */
  function meetInJunction(car: Car, turning: readonly Car[], lanes: Map<string, Car[]>): { gap: number; speed: number } {
    const turn = car.turn!;
    const own = bodies[car.vehicle.kind]!;
    const left = turn.path.length - car.s;
    let found = { gap: Infinity, speed: 0 };
    const last = lanes.get(`${turn.road}:${turn.dir}:${turn.lane}`)?.find((o) => o !== car);
    if (last) {
      const setback = turn.road === car.road ? 14 : t.nodes[turn.node]!.radius;
      found = { gap: left + last.s - setback - own.halfLength - bodies[last.vehicle.kind]!.halfLength, speed: last.v };
    }
    // Stood here too long, each waiting for the other: someone has to go.
    if (car.waited > GIVE_UP) return found;
    let way: Step[] | null = null;
    for (const o of turning) {
      if (o === car || !o.turn || o.turn.node !== turn.node) continue;
      const theirs = o.turn.path.length - o.s;
      if (theirs > left || (theirs === left && o.vehicle.id > car.vehicle.id)) continue;
      const body = bodies[o.vehicle.kind]!;
      const shape = (seconds: number): Shape => {
        const p = sampleAt(o.turn!.path, o.s + o.v * seconds, scratch);
        return { x: p.x - p.tz * o.shift, z: p.z + p.tx * o.shift, heading: Math.atan2(p.tx, -p.tz), halfLength: body.halfLength, halfWidth: body.halfWidth };
      };
      way ??= wayOf(car, t.roads[car.road]!, Math.min(left + 3, 24));
      if (way.length === 0) break;
      const gap = clearFor(way, car.shift, car.shift, own, o.v > 1 ? [shape(0), shape(0.6), shape(1.2)] : [shape(0)], 0.3) - 1;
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
    if (car.plan && !car.plan.left) car.plan = { ...car.plan, lane: Math.min(lane, PROFILES[t.roads[car.plan.road]!.cls].lanes.length - 1) };
    const at = into.findIndex((o) => o.s > car.s);
    into.splice(at < 0 ? into.length : at, 0, car);
    return true;
  }

  /** Puts a knocked car that can still drive back into the lane it is nearest to. */
  function carryOn(w: Vehicle, cop: CarState): Car | null {
    const hit = nearestRoad(w.u, -w.s, 16);
    if (!hit || Math.hypot(w.u - cop.x, -w.s - cop.z) < 9) return null;
    const road = t.roads[hit.road]!, prof = PROFILES[road.cls];
    const p = sampleAt(road.path, hit.s);
    const dir: Dir = Math.sin(w.yaw) * p.tx - Math.cos(w.yaw) * p.tz >= 0 ? 1 : -1;
    const s = dir > 0 ? hit.s : road.path.length - hit.s;
    const end = t.nodes[endNode(road, dir)]!, start = t.nodes[dir > 0 ? road.from : road.to]!;
    if (s < start.radius + 5 || s > road.path.length - end.radius - 5) return null;
    const mid = lanePoint(road, dir, s, 0);
    const side = (-w.s - mid.z) * mid.tx - (w.u - mid.x) * mid.tz;
    const lean = wrapAngle(w.yaw - Math.atan2(mid.tx, -mid.tz));
    if (side < 0 || side > prof.kerb || Math.abs(lean) > ASKEW) return null;
    const lane = prof.lanes.reduce((best, at, i) => (Math.abs(at - side) < Math.abs(prof.lanes[best]! - side) ? i : best), 0);
    if (cars.some((c) => !c.turn && c.road === road.id && c.dir === dir && c.lane === lane && c.s >= s && c.s - s < 9)) return null;
    const cruise = w.cruise || prof.speed;
    return { vehicle: { ...w, stun: 0, v: 0, vu: 0, yawRate: 0 }, road: road.id, dir, lane, s, turn: null, plan: plan(road, dir, lane),
      v: 0, cruise, shift: side - prof.lanes[lane]!, shiftV: 0, leaving: -1, hold: 0, headOn: false, stuck: 0, honked: 0, x: w.u, z: -w.s, heading: w.yaw, lean,
      next: null, round: null, look: 0, waited: 0 };
  }

  function moveWrecks(cop: CarState, spec: CarSpec, others: readonly Vehicle[], dt: number): void {
    const obstacles = obstaclesFor(cop, spec, others);
    wrecks = wrecks.map((w) => skid(w, dt)).filter((w) => {
      const knock = knocks.get(w.id);
      if (!knock || knock.worst > NUDGE) return true;
      knock.still = w.v === 0 && w.vu === 0 ? knock.still + dt : 0;
      if (knock.still < SHAKEN || chaseNear(w.u, -w.s, obstacles)) return true;
      const car = carryOn(w, cop);
      if (!car) return true;
      knocks.delete(w.id);
      cars.push(car);
      return false;
    });
  }

  function mayEnter(car: Car, road: Road, nodeId: number,
    approaching: Map<number, Approach[]>, toStop: number) {
    const mine = `${car.road}:${car.dir}`;
    if (phases(nodeId)) {
      const light = signal(nodeId, road.id);
      // Too close to stop comfortably on amber: carry on through.
      if (light !== 'green' && !(light === 'amber' && toStop < Math.max(3, car.v * car.v / 12 + 2))) return false;
      // Turning left waits for whoever is coming the other way, until the light is going.
      return !car.plan?.left || light === 'amber' || !(approaching.get(nodeId) ?? []).some((o) =>
        o.approach !== mine && !o.left && o.moving && o.eta < LEFT_GAP && signal(nodeId, o.road) !== 'red');
    }
    // Quiet streets: first come, first served, and the bigger road first.
    const rank = PROFILES[road.cls].rank;
    const state = nodeState(nodeId);
    if (state.inside > 0 && state.holder !== mine) return false;
    for (const other of approaching.get(nodeId) ?? []) {
      if (other.approach !== mine && other.rank > rank && other.eta < 4) return false;
    }
    if (state.holder === mine && now - state.since > 9) {
      if ((approaching.get(nodeId) ?? []).some((o) => o.approach !== mine && o.eta < 1)) return false;
    }
    return true;
  }

  function reset() {
    if (fixed) return;
    cars = [];
    wrecks = [];
    knocks.clear();
    visible = [];
    nodes.clear();
    filled = false;
    refill = now = 0;
  }

  return {
    get vehicles() { return visible; },
    get watching() { return watching; },
    set watching(value) {
      if (value === watching) return;
      watching = value;
      reset();
    },
    get level() { return level; },
    set level(value) {
      if (value === level) return;
      level = value;
      reset();
    },
    others: [], pursued: null, fleeing: null, closed: null,
    take(id) {
      const car = cars.find((c) => c.vehicle.id === id);
      const vehicle = car?.vehicle ?? wrecks.find((w) => w.id === id) ?? (fixed ? visible.find((v) => v.id === id) : undefined);
      cars = cars.filter((c) => c.vehicle.id !== id);
      wrecks = wrecks.filter((w) => w.id !== id);
      visible = visible.filter((v) => v.id !== id);
      return vehicle;
    },
    place(list, still = false) {
      fixed = true;
      parked = still;
      visible = list.slice();
    },
    clearAround(car) {
      // A cruiser put back on the road at a standstill finds the same traffic there, less what it would land on.
      if (fixed || !filled || car.vf > 0) return reset();
      const apart = (v: Vehicle) => Math.hypot(v.u - car.x, -v.s - car.z) > ROOM_TO_LAND;
      cars = cars.filter((c) => apart(c.vehicle));
      wrecks = wrecks.filter(apart);
      visible = visible.filter(apart);
    },
    limit: () => null,
    step(cop, dt, spec) {
      if (fixed) {
        visible = visible.map((v) => {
          if (v.stun) return skid(v, dt);
          if (parked) return v;
          return { ...v, s: v.s + v.v * dt * Math.cos(v.yaw), u: v.u + v.v * dt * Math.sin(v.yaw), wheel: v.wheel + v.v * dt };
        });
        return this.contact(cop, spec);
      }
      if (level === 'off' && !watching) {
        visible = wrecks = wrecks.map((w) => skid(w, dt));
        return this.contact(cop, spec);
      }
      now += dt;
      signalClock.time += dt;
      if (!filled || now >= refill) {
        populate(cop, !filled);
        filled = true;
        refill = now + 0.5;
      }
      advance(cop, spec, dt, this.others);
      moveWrecks(cop, spec, this.others, dt);
      visible = [...cars.map((c) => c.vehicle), ...wrecks];
      return this.contact(cop, spec);
    },
    contact(car, spec) {
      let pushed = car, impact = 0, id = 0;
      const contacts: Hit['contacts'][number][] = [];
      for (let i = 0; i < visible.length; i++) {
        const v = visible[i]!;
        if (Math.abs(v.s + pushed.z) > 12 || Math.abs(v.u - pushed.x) > 12) continue;
        const hit = bump(spec, pushed, bodies[v.kind]!, {
          x: v.u, z: -v.s, heading: v.yaw + (v.dir < 0 ? Math.PI : 0), vf: v.v, vr: v.vu, yawRate: v.yawRate,
        });
        if (!hit) continue;
        pushed = hit.car;
        const other = hit.other;
        const struck: Vehicle = { ...v, u: other.x, s: -other.z, dir: 1, yaw: wrapAngle(other.heading),
          v: other.vf, vu: other.vr, yawRate: other.yawRate, stun: 1, horn: hit.closing > 4 ? 1.2 : undefined };
        visible[i] = struck;
        if (!fixed) {
          knocks.set(v.id, { worst: Math.max(hit.closing, knocks.get(v.id)?.worst ?? 0), still: 0 });
          // A struck car leaves its lane for good and becomes a wreck for the others to avoid.
          cars = cars.filter((c) => c.vehicle.id !== v.id);
          const w = wrecks.findIndex((x) => x.id === v.id);
          if (w >= 0) wrecks[w] = struck; else wrecks.push(struck);
        }
        contacts.push({ id: v.id, closing: hit.closing });
        if (hit.closing >= impact) { impact = hit.closing; id = v.id; }
      }
      return contacts.length ? { car: pushed, impact: impact > 1.2 ? impact : 0, id, contacts } : null;
    },
  };
}
