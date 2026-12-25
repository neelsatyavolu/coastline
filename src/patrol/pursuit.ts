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
import type { Nerve } from './calls';
import { createGear, type GearKind } from './gear';
import { asTraffic } from './roadside';
import { START_S } from './town/layout';
import { createTownDriver } from './town/driver';
import { createHighwayDriver } from './highwayDriver';
import { patrolRoad } from '../world/roadProfile';
import { paceOf, PURSUIT_SPEED } from './pace';
import { createPin } from './pinned';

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

/** A suspect pulled over somewhere bolts when the cruiser is this close (m), or after this long (s). */
export const BOLT = 120;
export const PATIENCE = 90;
/** Seconds a suspect who left before the cruiser came can be out of reach before losing it starts to count. */
export const HEAD_START = 45;
/** Close enough for the chase to be on, m. */
const MET = 300;
/** Seconds stopped nose to nose with the cruiser before a suspect who yields gives up. */
const YIELD = 0.8;
/** Seconds at a standstill right by the cruiser after which any suspect has nowhere left to go. */
const STALEMATE = 3;
/** After the cruiser touches it, a suspect sliding this far (rad) within this long (s) was PITted. */
const PIT_SLIDE = 0.6;
const PIT_WINDOW = 1.6;
/** Share of the suspect's car a spin wears out. */
const PIT_WEAR = 0.2;
/** The same for each second run on torn tyres, above this speed (m/s): a strip is worth a spin or more. */
const RIM_WEAR = 0.012;
const RIM_SPEED = 8;
/** How fast a suspect slips away while the helicopter has its light on them. */
const WATCHED = 1 / 3;

export interface Situation extends Nerve {
  /** Pulled over until the cruiser arrives, rather than already running. */
  readonly waiting?: boolean;
}

export function createPursuit(traffic: Traffic, start: CarState, seed = 1, target = SUPRA.spec, cruise = PURSUIT_SPEED, situation: Situation = {}) {
  const townDriver = patrolRoad ? createTownDriver(seed, target, cruise, situation) : null;
  const driver = townDriver ?? createHighwayDriver(target, cruise);
  const gear = createGear();
  let waiting = !!situation.waiting;
  let waited = 0;
  let cornered = 0;
  let still = 0;
  const pin = createPin();
  let surrendered = false;
  let tapped = 0;
  let pits = 0;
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
  let met = !situation.waiting;
  let watched = false;
  let outcome: 'caught' | 'escaped' | null = null;

  return {
    target,
    get backup() { return backup; },
    get suspect() { return suspect; },
    get damage() { return marks.damage; },
    get wreckage() { return wreckage; },
    get disabled() { return wreckage >= 1 || surrendered; },
    get surrendered() { return surrendered; },
    /** Still pulled over, and for how long. */
    get waiting() { return waiting; },
    get waited() { return waited; },
    /** Times the cruiser spun it out. */
    get pits() { return pits; },
    gear,
    /** Calls for a spike strip or roadblock ahead of the suspect. */
    call(kind: GearKind) {
      return !!townDriver && !waiting && !outcome && wreckage < 1 && !surrendered
        && gear.call(kind, suspect, townDriver.ahead);
    },
    get contained() { return driver.contained; },
    get branch() { return driver.branch; },
    get telemetry() { return telemetry; },
    get impact() { return impact; },
    get elapsed() { return elapsed; },
    get held() { return held; },
    get lost() { return lost; },
    /** Seconds until they are gone for good, at this distance. */
    get slipping() { return (LOSE - lost) / (watched ? WATCHED : 1); },
    get outcome() { return outcome; },
    /** The helicopter can see the suspect. */
    set watched(on: boolean) { watched = on; },
    step(cop: CarState, spec: CarSpec, dt: number, backupReady = true) {
      impact = 0;
      if (waiting) {
        waited += dt;
        const near = Math.hypot(cop.x - suspect.x, cop.z - suspect.z) < BOLT;
        if (!near && waited < PATIENCE) return null;
        waiting = false;
      }
      const down = wreckage >= 1 || surrendered;
      // Sirens on: traffic up the road moves over for the chase.
      traffic.fleeing = outcome || down ? null : suspect;
      if (outcome === 'escaped') return null;
      if (spec !== paced) driver.pace(paceOf(paced = spec));
      const around = gear.block.length ? [...traffic.vehicles, ...gear.block.map((unit) => asTraffic(unit))] : traffic.vehicles;
      const result = driver.step(suspect, cop, around, dt, outcome === 'caught' || down);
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
      const obstacle = gear.step(suspect, target, cop, dt);
      if (obstacle.impact > 0) {
        bumps.push({ side: 'front', speed: obstacle.impact });
        impact = Math.max(impact, obstacle.impact);
        driver.hit(obstacle.impact);
      }
      suspect = obstacle.car;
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
        if (tapped === 0 && speedOf(suspect) > 10) tapped = PIT_WINDOW;
      }
      if (tapped > 0) {
        tapped -= dt;
        if (!outcome && Math.abs(Math.atan2(suspect.vr, Math.max(1, Math.abs(suspect.vf)))) > PIT_SLIDE) {
          pits++;
          wreckage = Math.min(1, wreckage + PIT_WEAR / (situation.tough ?? 1));
          // One slide counts once.
          tapped = -4;
        }
      } else tapped = Math.min(0, tapped + dt);
      const mobile = !outcome && !driver.contained && !down;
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
        clear = hit || assist || contact || obstacle.impact || impact || telemetry.scrape ? 0 : clear + dt;
        if (clear > 0.75) peak = 0;
        const severity = Math.min(0.6, (impact * impact - 100) / 900) / (situation.tough ?? 1);
        if (severity > peak) {
          wreckage = Math.min(1, wreckage + severity - peak);
          peak = severity;
        }
        if (suspect.flat && speedOf(suspect) > RIM_SPEED) wreckage = Math.min(1, wreckage + RIM_WEAR * dt / (situation.tough ?? 1));
        elapsed += dt;
        const gap = Math.hypot(cop.x - suspect.x, cop.z - suspect.z);
        if (situation.yields && !surrendered) {
          cornered = gap < 9 && speedOf(suspect) < 2.5 ? cornered + dt : 0;
          surrendered = cornered > YIELD;
        }
        if (pin.step(suspect, gap, dt) && wreckage < 1) surrendered = true;
        const stopped = speedOf(cop) < 1.5 && speedOf(suspect) < 1.5;
        still = gap <= 7 && stopped ? still + dt : 0;
        held = gap <= 7 && stopped && (driver.contained || down || still > STALEMATE) ? held + dt : 0;
        met ||= gap < MET || elapsed > HEAD_START;
        lost = met && gap > ESCAPE_GAP ? lost + dt * (watched ? WATCHED : 1) : 0;
        if (held >= HOLD - 1e-6) outcome = 'caught';
        if (lost >= LOSE - 1e-6) outcome = 'escaped';
      }
      return hit;
    },
  };
}
