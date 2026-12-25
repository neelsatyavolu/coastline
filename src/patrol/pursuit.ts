import { SUPRA } from '../car/catalog/supra';
import type { CarEntry, CarSpec } from '../car/catalog/types';
import { LT765 } from '../car/catalog/765lt';
import { createDamageKeeper, sideOf, type Bump } from '../car/damage/state';
import { wheelRpm } from '../car/drivetrain';
import { spawn, speedOf, type CarState, type Telemetry } from '../car/physics';
import { bump } from '../net/contact';
import { DROP_BEHIND } from '../traffic/sim/spawn';
import type { Traffic } from '../traffic/sim/traffic';
import { createBackup, joinAt } from './backup';
import { START_S } from './town/layout';
import { createTownDriver } from './town/driver';
import { createHighwayDriver } from './highwayDriver';
import { patrolRoad } from '../world/roadProfile';
import { paceOf, PURSUIT_SPEED } from './pace';

// On the highway: three lanes each way, with room to get up to speed before the first merge.
export const PATROL_START = patrolRoad ? START_S : 16600;
/** Opening speeds (m/s) and the suspect's lead (m). A highway bend taken at the town's
 * 44 m/s start has the suspect lift mid-corner and spin, so the highway starts gentler. */
export const OPENING = patrolRoad ? { cruiser: 36, suspect: 44, lead: 44 } : { cruiser: 25, suspect: 27, lead: 30 };
/** The car that runs in the opening chase. The Supra tops out at 174 mph, below the
 * Hellcat's 196, so the Hellcat chases a 205 mph 765LT. In the town bench it ran
 * faster than the Supra with fewer wrecks; the Vanquish, on road tyres, ran slower. */
export const suspectFor = (cruiser: string): { entry: CarEntry; name: string; short: string } => cruiser === 'hellcat'
  ? { entry: LT765, name: 'McLaren 765LT', short: 'McLaren 765LT' } : { entry: SUPRA, name: 'Toyota Supra', short: 'Supra' };
export const HOLD = 4;
export const LOSE = 15;
export const ESCAPE_GAP = 800;
/** Share of the spin a contact from the player's car puts into the suspect. */
export const PIT_RESIST = 0.55;

export function rolling(spec: CarSpec, s: number, vf: number): CarState {
  const car = patrolRoad ? { ...spawn(s), x: 1.9, heading: 0 } : spawn(s);
  let gear = 1;
  while (gear < spec.gears.length && wheelRpm(spec, vf, gear) > spec.redlineRpm * 0.8) gear++;
  return { ...car, vf, drivetrain: { ...car.drivetrain, gear, rpm: wheelRpm(spec, vf, gear) } };
}

export function createPursuit(traffic: Traffic, start: CarState, seed = 1, target = SUPRA.spec, cruise = PURSUIT_SPEED) {
  const driver = patrolRoad ? createTownDriver(seed, target, cruise) : createHighwayDriver(target, cruise);
  let paced: CarSpec | undefined;
  let backup: ReturnType<typeof createBackup> | null = null;
  let dispatchAt = 5;
  let suspect = start;
  const marks = createDamageKeeper();
  let wreckage = 0;
  let peak = 0;
  let clear = 0;
  let telemetry: Telemetry | undefined;
  let impact = 0;
  let elapsed = 0;
  let held = 0;
  let lost = 0;
  let outcome: 'caught' | 'escaped' | null = null;

  return {
    target,
    get backup() { return backup; },
    get suspect() { return suspect; },
    get damage() { return marks.damage; },
    get wreckage() { return wreckage; },
    get disabled() { return wreckage >= 1; },
    get contained() { return driver.contained; },
    get branch() { return driver.branch; },
    get telemetry() { return telemetry; },
    get impact() { return impact; },
    get elapsed() { return elapsed; },
    get held() { return held; },
    get lost() { return lost; },
    get outcome() { return outcome; },
    step(cop: CarState, spec: CarSpec, dt: number, backupReady = true) {
      impact = 0;
      // Sirens on: traffic up the road moves over for the chase.
      traffic.fleeing = outcome || wreckage >= 1 ? null : suspect;
      if (outcome === 'escaped') return null;
      if (spec !== paced) driver.pace(paceOf(paced = spec));
      const result = driver.step(suspect, cop, traffic.vehicles, dt, outcome === 'caught' || wreckage >= 1);
      suspect = result.car;
      telemetry = result.telemetry;
      impact = telemetry.impact;
      const bumps: Bump[] = [];
      if (impact > 0) bumps.push({ side: 'front', speed: impact });
      const contact = traffic.contact(suspect, target);
      if (contact) {
        const side = sideOf(suspect.heading, suspect.x - contact.car.x, suspect.z - contact.car.z);
        bumps.push({ side, speed: contact.impact });
        impact = Math.max(impact, contact.impact);
        suspect = contact.car;
        driver.hit(contact.impact);
      }
      // The same two-body solver as shared drives. Neither car gets a scripted spin.
      const hit = bump(spec, cop, target, suspect);
      if (hit) {
        const side = sideOf(suspect.heading, cop.x - suspect.x, cop.z - suspect.z);
        bumps.push({ side, speed: hit.closing });
        impact = Math.max(impact, hit.closing);
        cop = hit.car;
        // The suspect's weight and a braced driver take some of the twist out of a PIT.
        suspect = {
          ...suspect, ...hit.other,
          yawRate: suspect.yawRate + (hit.other.yawRate - suspect.yawRate) * PIT_RESIST,
          vr: suspect.vr + (hit.other.vr - suspect.vr) * (0.4 + 0.6 * PIT_RESIST),
        };
        driver.hit(hit.closing);
      }
      const mobile = !outcome && !driver.contained && wreckage < 1;
      // A stranded unit outside the live traffic area is relieved by another from behind.
      if (backup && Math.hypot(backup.car.x - cop.x, backup.car.z - cop.z) > DROP_BEHIND) {
        backup = null;
        dispatchAt = elapsed + 5;
      }
      if (!backup && backupReady && elapsed >= dispatchAt && mobile && cop.vf > 10) {
        const arrival = joinAt(cop, suspect, traffic.vehicles);
        if (arrival) backup = createBackup(arrival, target);
      }
      const assist = backup?.step(cop, suspect, traffic, dt, mobile);
      if (assist) {
        const side = sideOf(suspect.heading, suspect.x - assist.car.x, suspect.z - assist.car.z);
        bumps.push({ side, speed: assist.closing });
        impact = Math.max(impact, assist.closing);
        suspect = assist.car;
        driver.hit(assist.closing);
      }
      marks.step(bumps, [], dt, false);
      if (!outcome) {
        // Only the strongest blow in one collision counts. Mechanical damage
        // scales with the energy above a 10 m/s closing speed, unlike dents.
        clear = hit || assist || contact || impact || telemetry.scrape ? 0 : clear + dt;
        if (clear > 0.75) peak = 0;
        const severity = Math.min(0.6, (impact * impact - 100) / 900);
        if (severity > peak) {
          wreckage = Math.min(1, wreckage + severity - peak);
          peak = severity;
        }
        elapsed += dt;
        const gap = Math.hypot(cop.x - suspect.x, cop.z - suspect.z);
        const stopped = speedOf(cop) < 1.5 && speedOf(suspect) < 1.5;
        held = gap <= 7 && stopped && (driver.contained || wreckage >= 1) ? held + dt : 0;
        lost = gap > ESCAPE_GAP ? lost + dt : 0;
        if (held >= HOLD - 1e-6) outcome = 'caught';
        if (lost >= LOSE - 1e-6) outcome = 'escaped';
      }
      return hit;
    },
  };
}
