/**
 * A fleeing driver on the town's road graph: it picks each junction's exit to get away
 * from the cruiser, plans its speed for the corners ahead, and threads through traffic,
 * using the oncoming lanes and the sidewalks when they are clear.
 */
import { PATROL } from '../../car/catalog/patrol';
import type { CarSpec } from '../../car/catalog/types';
import { FLAT_GRIP, NO_CONTROLS, speedOf, steeringLimit, stepCar, type CarState } from '../../car/physics';
import { clamp, smoothstep, wrapAngle } from '../../core/math';
import { randomStream } from '../../core/noise';
import { overlap, playerBox } from '../../traffic/sim/collision';
import { halfLength, halfWidth, type Vehicle } from '../../traffic/sim/state';
import { surfaceGrip } from '../../world/conditions/grip';
import type { Nerve } from '../calls';
import { CHARGER_PACE, type Pace, pursuitPedal } from '../pace';
import { catchSlide, LOST, slipAngle } from '../recover';
import { clearanceAt, nearestRoad, TOWN_GROUND } from './ground';
import { PROFILES, town, type Road } from './layout';
import { project, sampleAt } from './path';

type Branch = 'left' | 'right' | 'straight';
/** How much of the 2.6 m margin behind a car in line to use when stopping for it, m. */
const STOP_SHORT = 2;
/** Room to a stopped or crawling car ahead within which it blocks the lane, however slowly we close, m. */
const QUEUE_ROOM = 25;
/** At speed, a queue this many seconds ahead is already in the way, metres per m/s. */
const QUEUE_TIME = 4;
/** Extra cost of the ordinary lanes of a divided road with a queue ahead at the junction. */
const QUEUE_SHOULDER = 25;
/** Seconds held at a standstill by traffic before creeping forward anyway, and that speed, m/s. */
const STALL = 1.2;
const CREEP = 5;
/** How far ahead a shoulder or sidewalk is checked for trees and parked cars, s, and the room it takes, m. */
const VERGE_TIME = 2;
const VERGE_ROOM = 1.45;
/** Speed for nosing into a junction with someone in it, m/s. */
const JUNCTION_CREEP = 6;
/** Below this speed a car in a junction is treated as stuck there, m/s. */
const STALLED = 3;
/** The cruiser this close is part of a box; traffic alone only slows the suspect down, m. */
const BOXING = 12;
/** Sideways acceleration a lane change is planned on, m/s². */
const LATERAL = 4;
/** A swipe at a cruiser alongside, and braking in front of one behind: how long each lasts and the
 * wait before the next, s, and how far across the swipe aims, m. */
const SWIPE = { lasts: 0.7, wait: 4, across: 3.2 } as const;
const CHECK = { lasts: 0.45, wait: 9 } as const;
/** Share of its speed a car on torn tyres still tries for. */
const LIMP = 0.55;
type Dir = 1 | -1;

/** A place on the route ahead of the suspect, on the side of the road it drives on. */
export interface Ahead { readonly x: number; readonly z: number; readonly heading: number; readonly road: Road }

/** Whether a stalled car or a wreck stands in a junction's box. Moving cars are left to the
 * crossing prediction: with sirens coming they are on their way out of it. */
function occupied(node: { x: number; z: number; radius: number }, traffic: readonly Vehicle[]): boolean {
  return traffic.some((v) => Math.abs(v.v) < STALLED && Math.hypot(v.u - node.x, -v.s - node.z) < node.radius + halfLength(v));
}

function trafficBox(v: Vehicle) {
  return { x: v.u, z: -v.s, heading: v.yaw + (v.dir < 0 ? Math.PI : 0), halfLength: halfLength(v), halfWidth: halfWidth(v) };
}

/** Room in front of or behind a disabled or spun car, in the car's actual heading. */
function blocked(spec: CarSpec, car: CarState, cop: CarState, traffic: readonly Vehicle[], sign: number): boolean {
  const box = playerBox(spec, car);
  const offset = sign * (box.halfLength + 0.9);
  const x = box.x + Math.sin(box.heading) * offset;
  const z = box.z - Math.cos(box.heading) * offset;
  const path = { ...box, x, z, halfLength: 0.9 };
  return clearanceAt(x, z) < 0.9 || !!overlap(path, playerBox(PATROL.spec, cop))
    || traffic.some((v) => overlap(path, trafficBox(v)));
}

/** Where the chase runs along a divided road's shoulder, or NaN on a road without one. */
function shoulderOf(road: Road): number {
  return road.cls === 'highway' ? PROFILES.highway.kerb - 1.6 : NaN;
}

/** Offsets worth driving at on this road: its own lanes, the centre line, the shoulder and
 * sidewalk, and the oncoming lanes. */
function offsetsFor(road: Road): number[] {
  const prof = PROFILES[road.cls];
  const own = [...prof.lanes];
  const verge = road.cls === 'highway' ? [shoulderOf(road)] : [prof.kerb - 1, prof.walk - 1.1];
  const oncoming = road.cls === 'highway' ? [] : prof.lanes.map((l) => -l);
  return [...own, ...(road.cls === 'highway' ? [] : [0]), ...verge, ...oncoming];
}

/** Rank gaps in the road's frame at the car, including the lanes we must cross to get there. */
function passingLane(car: CarState, cop: CarState, traffic: readonly Vehicle[], heading: number, u: number,
  lane: number, toTurn: number, road: Road, braking: number) {
  const prof = PROFILES[road.cls];
  const lanes = offsetsFor(road);
  const sin = Math.sin(heading), cos = Math.cos(heading);
  const speed = speedOf(car);
  const hold = toTurn < Math.max(95, speed * 3.6);
  // The shoulder of a divided road runs straight on through the junction, so it is open even near one.
  const shoulder = shoulderOf(road);
  const costs = lanes.map((l) => Math.abs(l - u) * 0.28 + (l === lane ? 0 : hold && l !== shoulder ? 19 : 0.8)
    + (l < 0 ? (hold ? Infinity : 3) : l === 0 ? 0.5 : l > prof.kerb ? 2.5 : l > prof.lanes.at(-1)! + 1 ? 1.2 : 0));
  const speeds = lanes.map(() => Infinity);
  // Whatever is in the car's path right now, until it has moved across out of the way.
  const inPath: { closing: number; room: number; stop: number }[] = [];
  let queueAhead = false;
  const consider = (x: number, z: number, yaw: number, vf: number, vr: number, length: number, width: number, yielding = true) => {
    const ahead = (x - car.x) * sin - (z - car.z) * cos;
    const other = u + (x - car.x) * cos + (z - car.z) * sin;
    if (ahead < -20 || ahead > Math.min(300, toTurn + 30) || Math.abs(other) > prof.walk + 2) return;
    const angle = yaw - heading;
    const along = vf * Math.cos(angle) - vr * Math.sin(angle);
    const across = vf * Math.sin(angle) + vr * Math.cos(angle);
    const side = Math.abs(Math.sin(angle));
    const front = Math.abs(Math.cos(angle));
    const room = ahead - length * front - width * side - 2.6;
    const clearance = width * front + length * side + 1.45;
    const closing = speed - along;
    const time = Math.max(0, room) / Math.max(1, closing);
    // Too far off to change lanes for yet, though a fast car may already need to brake for it.
    // A slow car just ahead is in the way however gently we close on it: queueing behind it is how a
    // suspect ends up boxed in.
    const queued = ahead > 0 && room < Math.max(QUEUE_ROOM, speed * QUEUE_TIME) && along < 3;
    if (queued && ahead < toTurn) queueAhead = true;
    const later = (!queued && time > (Math.abs(along) < 3 ? 4.5 : 3)) || (ahead < -length - 3 && closing >= 0);
    if (later && (ahead <= 0 || closing <= 0)) return;
    const at = other + Math.min(1.1, time) * across;
    // A car crossing the street sweeps every offset it passes while we arrive, not just where it is in a second.
    const sweep = Math.abs(across) > 2 ? [other + Math.max(0, time - 0.8) * across, other + Math.min(4, time + 0.8) * across] : [at, at];
    // Slower traffic going our way pulls over to the kerb for the siren behind us: pass it on the inside.
    if (yielding && front > 0.9 && Math.cos(angle) > 0 && closing > 2 && other > 0 && other < prof.kerb) {
      sweep[1] = Math.max(sweep[1]!, prof.pullOver - width - 0.3);
    }
    const lo = Math.min(sweep[0]!, sweep[1]!), hi = Math.max(sweep[0]!, sweep[1]!);
    const hits = (l: number) => l > lo - clearance && l < hi + clearance;
    // Fast enough to stop behind it in the room left, planned at the brakes this car has. At a crawl
    // it noses up close enough for the blocked check, which backs it out and round.
    const stop = Math.sqrt(Math.max(0, along) ** 2 + 2 * braking * Math.max(0, room + (front > 0.9 ? STOP_SHORT : 0) - speed * 0.25));
    if (ahead > 0 && hits(u)) inPath.push({ closing, room, stop });
    for (let i = 0; i < lanes.length; i++) {
      const l = lanes[i]!;
      if (hits(l)) {
        if (!later) costs[i]! += 8 + 20 / (time + 0.4);
        if (ahead > 0 && !later) speeds[i] = Math.min(speeds[i]!, stop);
      } else if (!later && time < 1.5 && (u - at) * (l - at) < 0) costs[i]! += 60;
    }
  };
  for (const v of traffic) consider(v.u, -v.s, v.yaw + (v.dir < 0 ? Math.PI : 0), v.v, v.vu, halfLength(v), halfWidth(v));
  consider(cop.x, cop.z, cop.heading, cop.vf, cop.vr, PATROL.spec.halfLength, PATROL.spec.halfWidth, false);
  // Solid things near the verge: trees and lamp posts on the sidewalk.
  for (let i = 0; i < lanes.length; i++) {
    const l = lanes[i]!;
    if (l <= prof.lanes.at(-1)! + 1) continue;
    for (let d = 6; d < Math.max(60, speed * VERGE_TIME); d += 4) {
      if (clearanceAt(car.x + sin * d + cos * (l - u), car.z - cos * d + sin * (l - u)) < VERGE_ROOM) { costs[i]! += 30; break; }
    }
  }
  // A queue at a divided road's junction soon fills every lane, as traffic waits at the line for
  // the sirens: the shoulder is the way through, and it has to be reached before the lanes close up.
  if (queueAhead && road.cls === 'highway') for (let i = 0; i < lanes.length; i++) if (lanes[i] !== shoulder) costs[i]! += QUEUE_SHOULDER;
  const best = costs.indexOf(Math.min(...costs));
  // A lane change takes time: brake for what it would reach before getting across.
  const across = Math.sqrt(2 * Math.abs(lanes[best]! - u) / LATERAL) + 0.3;
  let limit = speeds[best]!;
  for (const b of inPath) if (b.closing * across > b.room) limit = Math.min(limit, b.stop);
  return { lane: lanes[best]!, limit };
}

export function createTownDriver(seed: number, spec: CarSpec, cruise: number, nerve: Nerve = {}) {
  const t = town();
  const settings = { spec, transmission: 'auto', assist: 'off', ground: TOWN_GROUND } as const;
  const random = randomStream(seed);
  let road: Road = t.roads[0]!;
  let dir: Dir = 1;
  let next: { road: Road; dir: Dir; turn: number } | null = null;
  let hint = -1;
  let ready = false;
  let branch: Branch | null = null;
  let contained = false;
  let reaction = 0;
  let reverse = 0;
  let escapeSide = 0;
  let lane = 1.9;
  let pace = CHARGER_PACE;
  // The cruise was set against the Charger; a quicker cruiser brings it up, short of this car's own top speed.
  const top = () => Math.max(cruise, Math.min(cruise * pace.speed, spec.topSpeed * 0.97));
  let limit = cruise;
  let scan = 0;
  let waited = 0;
  /** Times it has had to back out on the way through this junction, and the exits that failed. */
  let retries = 0;
  let failed: number[] = [];
  /** Distance along the present street. */
  let along = 0;
  let swipe = 0, swipeSide = 0, check = 0, anger = 3;

  const endOf = (r: Road, d: Dir) => t.nodes[d > 0 ? r.to : r.from]!;
  const tangent = (r: Road, d: Dir, s: number) => {
    const p = sampleAt(r.path, d > 0 ? s : r.path.length - s);
    return { x: p.x, z: p.z, tx: p.tx * d, tz: p.tz * d };
  };
  const at = (r: Road, d: Dir, s: number, offset: number) => {
    const p = tangent(r, d, s);
    return { x: p.x - p.tz * offset, z: p.z + p.tx * offset };
  };

  function choose(cop: CarState, fresh = true) {
    if (fresh) { retries = 0; failed = []; }
    const node = endOf(road, dir);
    const inT = tangent(road, dir, road.path.length);
    const inHeading = Math.atan2(inT.tx, -inT.tz);
    const awayX = node.x - cop.x, awayZ = node.z - cop.z;
    const away = Math.hypot(awayX, awayZ) || 1;
    const options = node.roads.filter((r) => r !== road.id && (failed.length >= node.roads.length - 2 || !failed.includes(r))).map((id) => {
      const r = t.roads[id]!;
      const d: Dir = r.from === node.id ? 1 : -1;
      const out = tangent(r, d, 0);
      const turn = wrapAngle(Math.atan2(out.tx, -out.tz) - inHeading);
      const far = endOf(r, d);
      const dead = far.roads.length === 1;
      // Mostly a coin toss: a suspect that always ran straight away down the highway would
      // never leave it. Heading away from the cruiser and onto bigger roads tip the odds.
      const score = random() * 2 + 0.4 * (out.tx * awayX + out.tz * awayZ) / away
        + PROFILES[r.cls].rank * 0.3 + 0.25 * Math.cos(turn) - (dead ? 6 : 0);
      return { road: r, dir: d, turn, score };
    }).sort((a, b) => b.score - a.score);
    next = options[0] ?? null;
  }

  function locate(car: CarState, cop: CarState) {
    const hit = nearestRoad(car.x, car.z, 60);
    if (!hit) return;
    road = t.roads[hit.road]!;
    const p = sampleAt(road.path, hit.s);
    dir = Math.sin(car.heading) * p.tx - Math.cos(car.heading) * p.tz >= 0 ? 1 : -1;
    hint = hit.index;
    choose(cop);
  }

  function hit(speed: number) {
    if (speed < 10) return;
    reaction = Math.min(0.35, speed * 0.015);
    reverse = 0;
    scan = 0;
  }

  /** Turns on a cruiser that comes alongside or sits on the bumper. */
  function provoke(car: CarState, cop: CarState, speed: number, toTurn: number, dt: number) {
    swipe -= dt; check -= dt; anger -= dt;
    if (anger > 0 || speed < 12 || toTurn < 60) return;
    const dx = cop.x - car.x, dz = cop.z - car.z;
    const ahead = dx * Math.sin(car.heading) - dz * Math.cos(car.heading);
    const side = dx * Math.cos(car.heading) + dz * Math.sin(car.heading);
    if (Math.abs(ahead) < 5 && Math.abs(side) > 1.5 && Math.abs(side) < 6) {
      swipe = SWIPE.lasts;
      swipeSide = Math.sign(side);
      anger = SWIPE.wait;
    } else if (ahead < -5 && ahead > -13 && Math.abs(side) < 1.6 && speed > 18) {
      check = CHECK.lasts;
      anger = CHECK.wait;
    }
  }

  function drive(car: CarState, cop: CarState, traffic: readonly Vehicle[], dt: number, stopped: boolean) {
    if (!ready) { locate(car, cop); ready = true; }
    let proj = project(road.path, car.x, car.z, hint);
    hint = proj.index;
    let s = dir > 0 ? proj.s : road.path.length - proj.s;
    // Onto the next street once into it, or found again if knocked off the route. A car that
    // cuts the corner never reaches the end of the street it turned off.
    const entered = () => {
      if (!next) return false;
      const out = project(next.road.path, car.x, car.z);
      const along = next.dir > 0 ? out.s : next.road.path.length - out.s;
      return along > 2 && out.distance < proj.distance;
    };
    if (next && (s >= road.path.length - 1 || (s > road.path.length - endOf(road, dir).radius - 4 && entered()))) {
      road = next.road; dir = next.dir; hint = -1;
      proj = project(road.path, car.x, car.z);
      hint = proj.index;
      s = dir > 0 ? proj.s : road.path.length - proj.s;
      choose(cop);
    } else if (proj.distance > PROFILES[road.cls].walk + 25) {
      locate(car, cop);
      proj = project(road.path, car.x, car.z, hint);
      s = dir > 0 ? proj.s : road.path.length - proj.s;
    }
    along = s;
    const prof = PROFILES[road.cls];
    const u = proj.side * dir;
    const here = tangent(road, dir, s);
    const heading = Math.atan2(here.tx, -here.tz);
    const node = endOf(road, dir);
    const toNode = road.path.length - s;
    const toTurn = toNode - node.radius;
    branch = !next || toNode > 240 ? null : next.turn > 0.45 ? 'right' : next.turn < -0.45 ? 'left' : 'straight';
    // On a divided road's shoulder a left turn cuts back across the lanes queued at the line:
    // straight on or right is the way out from there.
    if (branch === 'left' && road.cls === 'highway' && u > prof.lanes.at(-1)! + 2 && toTurn < 120 && toTurn > 10) {
      failed.push(next!.road.id);
      choose(cop, false);
      branch = next ? (next.turn > 0.45 ? 'right' : next.turn < -0.45 ? 'left' : 'straight') : null;
    }

    const speed = speedOf(car);
    const grip = spec.grip * surfaceGrip.value * (car.flat ? FLAT_GRIP : 1);
    // Plan on what this car's brakes can do at the pedal the driver uses, not on a sports car's.
    const decel = Math.min(7 - 1.4 * smoothstep(0.16, 0.2, spec.cgHeight / spec.wheelbase),
      0.8 * 0.85 * spec.brakeForce / spec.mass);
    const front = speed < 5 && blocked(spec, car, cop, traffic, 1);
    const rear = (front || reverse > 0) && blocked(spec, car, cop, traffic, -1);
    // Hemmed in by traffic alone it shoves its way out; it gives up only with the cruiser in the box.
    contained = front && rear && Math.hypot(cop.x - car.x, cop.z - car.z) < BOXING;
    // A practised driver catches the slide from a PIT rather than braking into the spin.
    const save = stopped || contained ? null : catchSlide(spec, car);
    if (save) {
      reverse = 0;
      return save;
    }
    if (stopped || reaction > 0 || contained || (speed > 7 && Math.abs(slipAngle(car)) > LOST)) {
      reverse = 0;
      const pressure = Math.abs(car.vf) > 1 ? 1 : 0.35;
      return car.drivetrain.gear < 0 ? { ...NO_CONTROLS, throttle: pressure } : { ...NO_CONTROLS, brake: pressure };
    }
    if (front && reverse <= 0 && car.drivetrain.gear > 0) {
      // Back out on opposite lock and commit to a different gap.
      reverse = 2;
      // Backed out twice on the way into the same street: something blocks it, so take another.
      if (++retries >= 2 && next && toTurn < 40) {
        failed.push(next.road.id);
        choose(cop, false);
        retries = 0;
      }
      const choice = passingLane(car, cop, traffic, heading, u, lane, Infinity, road, decel * grip);
      escapeSide = Math.abs(choice.lane - u) > 2 ? Math.sign(choice.lane - u) : u > 3 ? -1 : 1;
      lane = clamp(u + 4.5 * escapeSide, -prof.walk, prof.walk);
      limit = top();
    }
    if (reverse > 0 && !rear) {
      reverse -= dt;
      return { ...NO_CONTROLS, brake: 0.86, steer: reverse > 0.85 ? 0 : -0.58 * escapeSide };
    }
    reverse = 0;
    if (car.drivetrain.gear < 0) {
      scan = 1.8;
      return { ...NO_CONTROLS, throttle: 1 };
    }

    scan -= dt;
    if (scan <= 0) {
      const choice = passingLane(car, cop, traffic, heading, u, lane, toTurn, road, decel * grip);
      lane = choice.lane;
      limit = Math.min(top(), choice.limit);
      scan = 0.12;
    }

    if (nerve.rams) provoke(car, cop, speed, toTurn, dt);
    const steerTo = swipe > 0 ? clamp(u + swipeSide * SWIPE.across, -prof.kerb, prof.walk - 1) : lane;

    // Aim at a point down the route: this street, then the next one past the junction.
    const look = 8 + speed * 0.5;
    let aimX: number, aimZ: number;
    if (s + look < road.path.length - node.radius * 0.5 || !next) {
      ({ x: aimX, z: aimZ } = at(road, dir, Math.min(road.path.length, s + look), steerTo));
    } else {
      const nextProf = PROFILES[next.road.cls];
      // Off the shoulder it keeps to the outside: cutting back to the inside lane at speed crosses
      // every lane of traffic past the junction.
      const outside = next.road.cls === 'highway' ? shoulderOf(next.road) : nextProf.lanes.at(-1)!;
      const exit = lane < 0 ? nextProf.lanes[0]!
        : lane > prof.lanes.at(-1)! + 2 && next.turn > -0.45 ? outside
        : nextProf.lanes[Math.min(nextProf.lanes.length - 1, next.turn > 0.45 ? 9 : 0)]!;
      const into = Math.max(node.radius, s + look - road.path.length);
      ({ x: aimX, z: aimZ } = at(next.road, next.dir, Math.min(next.road.path.length, into), exit));
    }

    // Speed for what is ahead: the bends in this street and the turn at the junction.
    const reach = speed * speed / (2 * decel * grip) + 40;
    // Traffic gives way to the suspect and it to them: after a moment at a standstill,
    // nose forward so one of them moves, or close enough to back out and go round.
    waited = speed < 1.5 ? waited + dt : 0;
    let target = waited > STALL ? Math.max(limit, CREEP) : limit;
    if (car.flat) target = Math.min(target, top() * LIMP);
    if (check > 0) target = Math.min(target, speed * 0.4);
    const ease = (v: number, d: number) => Math.sqrt(v * v + 2 * decel * grip * Math.max(0, d - speed * 0.32));
    let previous = heading;
    for (let d = 10; d < Math.min(reach, toNode); d += 10) {
      const p = tangent(road, dir, s + d);
      const h = Math.atan2(p.tx, -p.tz);
      const bend = Math.abs(wrapAngle(h - previous)) / 10;
      previous = h;
      if (bend > 1e-4) target = Math.min(target, ease(Math.sqrt(7.3 * grip / bend), d));
    }
    if (next) {
      const angle = Math.min(Math.abs(next.turn), 2.6);
      const radius = angle < 0.15 ? 400 : Math.max(7, (node.radius + 3) / Math.tan(angle / 2));
      target = Math.min(target, ease(Math.sqrt(7.3 * grip * radius), toTurn));
    } else {
      target = Math.min(target, ease(4, toNode - 10));
    }
    // A car stopped or turning inside the junction ahead: arrive able to stop at its edge.
    if (node.radius > 0 && toNode < reach + node.radius && occupied(node, traffic)) {
      target = Math.min(target, ease(JUNCTION_CREEP, toTurn - 3));
    }

    const desired = Math.atan2(aimX - car.x, car.z - aimZ);
    const error = wrapAngle(desired - car.heading);
    if (Math.abs(error) > 1.1) target = Math.min(target, 7);
    const slip = clamp(0.75 * car.vr / Math.max(8, speed), -0.04, 0.04);
    const limitRate = (8.3 - car.brake * 5) * grip / Math.max(6, speed);
    const distance = Math.max(4, Math.hypot(aimX - car.x, aimZ - car.z));
    const rate = clamp(2 * speed * Math.sin(error - slip) / distance, -limitRate, limitRate);
    const angle = rate * spec.wheelbase / Math.max(5, speed) + 0.23 * (rate - car.yawRate);
    const steer = clamp(angle / steeringLimit(spec, speed, false), -1, 1);
    const pedal = surfaceGrip.value * (1 - 0.55 * smoothstep(3, 8, Math.abs(car.accelRight)));
    const throttle = clamp((target - speed) * 0.45, 0, Math.min(pedal, pursuitPedal(spec, car, pace)));
    // Ease off the brake before the unloaded rear tyres break away on a lane change.
    const rearSlip = Math.abs(car.vr - car.yawRate * spec.toRear) / Math.max(8, speed);
    const brake = car.vf < -1 ? 1 : clamp((speed - target) * 0.45, 0, 0.85 - 0.77 * smoothstep(0.01, 0.05, rearSlip));
    return { ...NO_CONTROLS, steer, throttle, brake };
  }

  function step(car: CarState, cop: CarState, traffic: readonly Vehicle[], dt: number, stopped = false) {
    const controls = drive(car, cop, traffic, dt, stopped);
    reaction = Math.max(0, reaction - dt);
    const result = stepCar(car, controls, settings, dt);
    hit(result.telemetry.impact);
    return result;
  }

  return {
    step, hit, get contained() { return contained; }, get branch() { return branch; },
    /** Where the route will be `distance` on, clear of the junction between, or null past the end of it. */
    ahead(distance: number): Ahead | null {
      const node = endOf(road, dir);
      const clear = node.radius + 14;
      const spot = (r: Road, d: Dir, s: number): Ahead => {
        const p = tangent(r, d, s);
        return { x: p.x, z: p.z, heading: Math.atan2(p.tx, -p.tz), road: r };
      };
      if (along + distance < road.path.length - clear) return spot(road, dir, along + distance);
      if (!next) return null;
      const into = Math.max(clear, along + distance - road.path.length);
      return into < next.road.path.length - 10 ? spot(next.road, next.dir, into) : null;
    },
    /** Match the suspect to the cruiser chasing it. */
    pace(next: Pace) { pace = next; },
  };
}
