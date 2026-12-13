import { SUPRA } from '../car/catalog/supra';
import type { CarSpec } from '../car/catalog/types';
import { addDamage, NO_DAMAGE, sideOf } from '../car/damage/state';
import { wheelRpm } from '../car/drivetrain';
import { NO_CONTROLS, spawn, speedOf, stepCar, type CarState, type Telemetry } from '../car/physics';
import { bump } from '../net/contact';
import type { Traffic } from '../traffic/sim/traffic';
import { createDriver } from './driver';

// Three lanes each way, with room to get up to speed before the first merge.
export const PATROL_START = 16600;
export const HOLD = 2;
export const LOSE = 5;
const target = SUPRA.spec;

export function rolling(spec: CarSpec, s: number, vf: number): CarState {
  const car = spawn(s);
  let gear = 1;
  while (gear < spec.gears.length && wheelRpm(spec, vf, gear) > spec.redlineRpm * 0.8) gear++;
  return { ...car, vf, drivetrain: { ...car.drivetrain, gear, rpm: wheelRpm(spec, vf, gear) } };
}

export function createPursuit(traffic: Traffic, start: CarState) {
  const driver = createDriver();
  let suspect = start;
  let damage = NO_DAMAGE;
  let telemetry: Telemetry | undefined;
  let impact = 0;
  let elapsed = 0;
  let held = 0;
  let lost = 0;
  let outcome: 'caught' | 'escaped' | null = null;

  return {
    get suspect() { return suspect; },
    get damage() { return damage; },
    get telemetry() { return telemetry; },
    get impact() { return impact; },
    get elapsed() { return elapsed; },
    get held() { return held; },
    get lost() { return lost; },
    get outcome() { return outcome; },
    step(cop: CarState, spec: CarSpec, dt: number) {
      impact = 0;
      if (outcome === 'escaped') return null;
      const result = outcome === 'caught'
        ? stepCar(suspect, { ...NO_CONTROLS, brake: 0.45 }, { spec: target, assist: 'off', transmission: 'auto' }, dt)
        : driver.step(suspect, cop, traffic.vehicles, dt);
      suspect = result.car;
      telemetry = result.telemetry;
      impact = telemetry.impact;
      if (impact > 0) damage = addDamage(damage, 'front', impact);
      const contact = traffic.contact(suspect, target);
      if (contact) {
        const side = sideOf(suspect.heading, suspect.x - contact.car.x, suspect.z - contact.car.z);
        damage = addDamage(damage, side, contact.impact);
        impact = Math.max(impact, contact.impact);
        suspect = contact.car;
        driver.hit(contact.impact);
      }
      // The same two-body solver as shared drives. Neither car gets a scripted spin.
      const hit = bump(spec, cop, target, suspect);
      if (hit) {
        const side = sideOf(suspect.heading, cop.x - suspect.x, cop.z - suspect.z);
        damage = addDamage(damage, side, hit.closing);
        impact = Math.max(impact, hit.closing);
        cop = hit.car;
        suspect = { ...suspect, ...hit.other };
        driver.hit(hit.closing);
      }
      if (!outcome) {
        elapsed += dt;
        const gap = Math.hypot(cop.x - suspect.x, cop.z - suspect.z);
        const stopped = speedOf(cop) < 2 && speedOf(suspect) < 2;
        held = gap <= 10 && stopped ? held + dt : 0;
        lost = gap > 450 ? lost + dt : 0;
        if (held >= HOLD - 1e-6) outcome = 'caught';
        if (lost >= LOSE - 1e-6) outcome = 'escaped';
      }
      return hit;
    },
  };
}
