/**
 * The cars on the circuit, stepped together: the player's from the player's
 * wheel and pedals, the others from their drivers, all with the same physics,
 * then pushed apart where they touch. A driver left stuck (spun into a wall,
 * nosed into the grass) is put back on the line. Pure apart from the car physics.
 */
import type { CarSpec } from '../car/catalog/types';
import { speedOf, stepCar, type Assist, type CarState, type Controls, type Ground, type Telemetry } from '../car/physics';
import type { Transmission } from '../car/drivetrain';
import { bump } from '../net/contact';
import { drive, type Plan, type Skill, type Nearby } from './driver';
import type { RacingLine } from './line';
import { placed } from './ground';
import { headingAt, sampleAt, trackCoords, type Track } from './track';

export interface Entrant {
  readonly id: number;
  readonly car: CarState;
  /** How it drives and the speeds it aims for; null for the player. */
  readonly skill: Skill | null;
  readonly plan: Plan | null;
  /** Seconds it has been crawling after the start. */
  readonly stuck: number;
}

export interface FieldSetup {
  readonly track: Track;
  readonly ground: Ground;
  readonly spec: CarSpec;
  readonly line: RacingLine;
  readonly assist: Assist;
  readonly transmission: Transmission;
}

export interface FieldFrame {
  readonly dt: number;
  readonly sinceGo: number;
  readonly time: number;
  /** The player's wheel and pedals. */
  readonly controls: Controls;
  /** Cars that have finished, to cruise round. */
  readonly cooling: ReadonlySet<number>;
}

export interface FieldStep {
  readonly field: readonly Entrant[];
  /** The player's car's telemetry this step. */
  readonly telemetry: Telemetry | null;
  /** Hardest car-to-car hit on the player this step, m/s. */
  readonly contact: number;
}

const STUCK_SPEED = 2;
const STUCK_SECONDS = 3;
/** Cars this far apart cannot be touching, m. */
const NEAR = 7;

const held = (controls: Controls): Controls => ({ ...controls, throttle: 0, brake: 0, handbrake: true });

const nearby = (track: Track, car: CarState): Nearby => {
  const { s, u } = trackCoords(track, car.x, car.z);
  return { s, u, v: car.vf * Math.cos(car.heading - headingAt(track, s)) };
};

/** Back on the racing line where it is, at rest. */
function recover(setup: FieldSetup, entrant: Entrant): Entrant {
  const { s } = trackCoords(setup.track, entrant.car.x, entrant.car.z);
  return { ...entrant, car: placed(setup.track, s, sampleAt(setup.track, setup.line.offset, s)), stuck: 0 };
}

export function stepField(setup: FieldSetup, field: readonly Entrant[], frame: FieldFrame): FieldStep {
  const { track, spec } = setup;
  const settings = { spec, assist: setup.assist, transmission: setup.transmission, ground: setup.ground };
  const where = field.map((e) => nearby(track, e.car));
  let telemetry: Telemetry | null = null;
  let moved = field.map((entrant, i): Entrant => {
    const before = frame.sinceGo < 0;
    let controls: Controls;
    if (entrant.skill === null || entrant.plan === null) {
      controls = before ? held(frame.controls) : frame.controls;
    } else {
      controls = drive(entrant.car, spec, entrant.plan, entrant.skill, {
        sinceGo: frame.sinceGo, time: frame.time, seed: entrant.id, cooling: frame.cooling.has(entrant.id),
        others: where.filter((_, j) => j !== i),
      });
    }
    // Racing assists are the player's choice; the drivers use the same as the player.
    const step = stepCar(entrant.car, controls, entrant.skill === null ? settings : { ...settings, transmission: 'auto' }, frame.dt);
    if (entrant.skill === null) telemetry = step.telemetry;
    const crawling = entrant.skill !== null && frame.sinceGo > 2 && speedOf(step.car) < STUCK_SPEED;
    return { ...entrant, car: step.car, stuck: crawling ? entrant.stuck + frame.dt : 0 };
  });

  let contact = 0;
  for (let a = 0; a < moved.length; a++) {
    for (let b = a + 1; b < moved.length; b++) {
      const A = moved[a]!;
      const B = moved[b]!;
      if (Math.abs(A.car.x - B.car.x) > NEAR || Math.abs(A.car.z - B.car.z) > NEAR) continue;
      const hit = bump(spec, A.car, spec, B.car);
      if (!hit) continue;
      if (A.skill === null || B.skill === null) contact = Math.max(contact, hit.closing);
      moved = moved.map((e, k) => (k === a ? { ...A, car: hit.car } : k === b ? { ...B, car: { ...B.car, ...hit.other } } : e));
    }
  }
  moved = moved.map((e) => (e.skill !== null && e.stuck > STUCK_SECONDS ? recover(setup, e) : e));
  return { field: moved, telemetry, contact };
}

/** Grid slots behind the line, two by two and staggered; slot 0 is pole. */
export function gridSlot(track: Track, slot: number): { s: number; u: number } {
  return { s: track.length - 14 - slot * 8, u: slot % 2 === 0 ? -3.2 : 3.2 };
}
