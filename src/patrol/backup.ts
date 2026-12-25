/** A trailing unit follows the lead officer's route, including turns at junctions. */
import { PATROL } from '../car/catalog/patrol';
import { SUPRA } from '../car/catalog/supra';
import { NO_CONTROLS, speedOf, steeringLimit, stepCar, type CarState } from '../car/physics';
import { clamp, wrapAngle } from '../core/math';
import { bump } from '../net/contact';
import { worldX, type Vehicle } from '../traffic/sim/state';
import type { Traffic } from '../traffic/sim/traffic';
import { barrierLand, barrierSea } from '../world/lanes';
import { toRoadCoords } from '../world/road';
import { patrolRoad } from '../world/roadProfile';
import { clearanceAt, TOWN_GROUND } from './town/ground';
import { rolling } from './pursuit';

const spec = PATROL.spec;
const settings = { spec, assist: 'full', transmission: 'auto', ground: patrolRoad ? TOWN_GROUND : undefined } as const;

/** Room around a point: to the nearest town obstacle, or to the highway's barriers. */
function roomAt(x: number, z: number): number {
  if (patrolRoad) return clearanceAt(x, z);
  const { s, u } = toRoadCoords(x, z);
  return Math.min(barrierSea(s) - u, u - barrierLand(s));
}
const distance = (a: CarState, b: CarState) => Math.hypot(a.x - b.x, a.z - b.z);

/** Sliding well off its heading, spinning, or nearly stopped. */
export function spun(car: CarState): boolean {
  const speed = speedOf(car);
  if (speed < 6) return true;
  return Math.abs(car.yawRate) > 1 || Math.abs(Math.atan2(car.vr, Math.abs(car.vf))) > 0.5;
}

/** Wait for a clear approach instead of spawning through a block at a corner. */
export function joinAt(cop: CarState, suspect: CarState, cars: readonly Vehicle[]): CarState | null {
  const { heading } = cop;
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  for (let d = 58; d > 0; d -= 5) {
    if (roomAt(cop.x - sin * d, cop.z + cos * d) < 2) return null;
  }
  const x = cop.x - sin * 58;
  const z = cop.z + cos * 58;
  if (Math.hypot(x - suspect.x, z - suspect.z) < 18 || cars.some((v) => Math.hypot(worldX(v) - x, -v.s - z) < 13)) return null;
  return { ...rolling(spec, -z, Math.min(cop.vf + 9, spec.topSpeed)), x, z, heading };
}

export function createBackup(start: CarState, targetSpec = SUPRA.spec) {
  const trail: CarState[] = [];
  let car = start;
  let rest = 0;
  let ramming = false;
  let pinning = false;

  return {
    get car() { return car; },
    get ramming() { return ramming; },
    /** Driving into a spun or stalled suspect to pin it before it can drive off again. */
    get pinning() { return pinning; },
    step(cop: CarState, suspect: CarState, traffic: Traffic, dt: number, active: boolean) {
      rest = Math.max(0, rest - dt);
      const speed = speedOf(car);
      const gap = distance(car, cop);
      const sin = Math.sin(car.heading);
      const cos = Math.cos(car.heading);
      const ahead = (x: number, z: number) => (x - car.x) * sin - (z - car.z) * cos;
      const across = (x: number, z: number) => (x - car.x) * cos + (z - car.z) * sin;
      const lead = ahead(cop.x, cop.z);
      const target = ahead(suspect.x, suspect.z);
      const lateral = across(suspect.x, suspect.z);

      // Follow successive points on the player's path, not a chord through a building.
      const last = trail.at(-1);
      if (!last || distance(last, cop) >= 2) trail.push(cop);
      const look = 5 + speed * 0.53;
      while (trail.length && (distance(car, trail[0]!) < look || ahead(trail[0]!.x, trail[0]!.z) < 0 || trail.length > 180)) trail.shift();
      const next = trail[0] ?? cop;
      let room = Infinity;
      for (const v of traffic.vehicles) {
        const d = ahead(worldX(v), -v.s);
        if (d > 0 && Math.abs(across(worldX(v), -v.s)) < 2.8) room = Math.min(room, d);
      }
      ramming = active && rest === 0 && cop.vf > 10 && suspect.vf > 9 && target > 0 && target < 70
        && lead > target + 7 && Math.abs(lateral) < 5 && room > target + 6
        && Math.abs(wrapAngle(suspect.heading - car.heading)) < 0.4;
      // After a PIT the suspect is sliding or stopped: go straight in and pin it, unless
      // the player's car is in the way.
      const reach = distance(car, suspect);
      const copInWay = lead > 0 && lead < target && Math.abs(across(cop.x, cop.z)) < 3;
      pinning = active && rest < 0.3 && reach < 160 && !copInWay && spun(suspect);
      if (pinning) ramming = false;
      const aim = ramming || pinning ? suspect : next;
      const error = wrapAngle(Math.atan2(aim.x - car.x, car.z - aim.z) - car.heading);
      const radius = Math.max(5, distance(car, aim));
      const curvature = 2 * Math.sin(error) / radius;
      const lock = Math.atan(spec.wheelbase * curvature * (1 + speed * speed * 0.0006));
      const steer = clamp(lock / steeringLimit(spec, speed), -1, 1);

      const separation = ramming ? 7 : 12 + 0.2 * speed;
      const closing = gap - separation;
      const approach = ramming ? cop.vf + Math.sqrt(10 * Math.max(0, closing)) : Math.sqrt(Math.max(0, cop.vf ** 2 + 16 * closing));
      let limit = Math.min(spec.topSpeed, cop.vf + clamp(closing * 0.8, -15, 12),
        approach, Math.sqrt(9 / Math.max(0.001, Math.abs(curvature))));
      if (ramming) limit = Math.min(limit, suspect.vf + 12);
      else if (target > 0 && Math.abs(lateral) < 2.5) limit = Math.min(limit, suspect.vf + target * 0.6 - 6);
      if (room < 60) limit = Math.min(limit, Math.max(0, room - 7));
      if (lead < 5 || gap < separation * 0.7) limit = 0;
      // Arrive hard enough to shove it, then keep leaning on it.
      if (pinning) limit = Math.min(spec.topSpeed, reach < 7 ? 4 : 13 + reach * 0.3, Math.sqrt(14 / Math.max(0.001, Math.abs(curvature))) + 4);
      const throttle = clamp((limit - speed) * 0.45, 0, 1);
      const brake = limit < 1 && speed < 1 ? 0.35 : clamp((speed - limit) * 0.32, 0, 1);
      car = stepCar(car, { ...NO_CONTROLS, steer, throttle, brake }, settings, dt).car;
      car = traffic.contact(car, spec)?.car ?? car;
      // If the player stops abruptly, only the trailing unit takes the impact.
      car = bump(spec, car, spec, cop)?.car ?? car;
      const hit = bump(targetSpec, suspect, spec, car);
      if (hit) {
        car = { ...car, ...hit.other };
        // A pin keeps pushing; a moving ram backs off to try again.
        rest = pinning ? 0 : 4;
        ramming = false;
      }
      return hit;
    },
  };
}
