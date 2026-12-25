/** What an officer can call for during a chase in town: a spike strip across the road ahead of
 * the suspect, and two parked cruisers to block it. */
import { PATROL } from '../car/catalog/patrol';
import type { CarSpec } from '../car/catalog/types';
import { NO_CONTROLS, speedOf, stepCar, type CarState } from '../car/physics';
import { bump } from '../net/contact';
import { onSpikes, SPIKE_DEPTH } from '../police/spikes';
import type { Box } from '../traffic/sim/collision';
import type { Ahead } from './town/driver';
import { TOWN_GROUND } from './town/ground';
import { PROFILES } from './town/layout';
import { carAt } from './town/spots';

export type GearKind = 'spikes' | 'roadblock';
/** Seconds before the next one is ready, and into a chase before the first. */
export const COOLDOWN: Readonly<Record<GearKind, number>> = { spikes: 40, roadblock: 55 };
export const FIRST = 8;
/** Seconds of the suspect's driving ahead it is laid, and the least distance, m. */
const LEAD: Readonly<Record<GearKind, readonly [number, number]>> = { spikes: [4.5, 110], roadblock: [6, 160] };
/** Seconds the suspect's tyres stay torn. */
export const TORN = 25;
/** With both cars this far from it once either has come near, or after `BLOCK_LIFE` seconds, a roadblock is called off, m. */
const FAR = 500;
const BLOCK_LIFE = 30;
/** Seconds a strip lies unused before it is pulled in. */
const STRIP_LIFE = 25;

export interface Strip extends Box { readonly age: number }

const settings = { spec: PATROL.spec, assist: 'full', transmission: 'auto', ground: TOWN_GROUND } as const;
const HELD = { ...NO_CONTROLS, brake: 1, handbrake: true };

const beside = (at: Ahead, offset: number, forward = 0) => ({
  x: at.x + Math.cos(at.heading) * offset + Math.sin(at.heading) * forward,
  z: at.z + Math.sin(at.heading) * offset - Math.cos(at.heading) * forward,
});

export interface Gear {
  readonly strip: Strip | null;
  readonly block: readonly CarState[];
  readonly wait: Readonly<Record<GearKind, number>>;
  /** The suspect ran over the strip in this step. */
  readonly burst: boolean;
  /** Something laid slowed the suspect in this chase. */
  readonly helped: boolean;
  /** Lays it on the route ahead; false while it is not ready or there is nowhere to put it. */
  call(kind: GearKind, suspect: CarState, ahead: (distance: number) => Ahead | null): boolean;
  /** One step: the suspect after what it ran into, and how hard. */
  step(suspect: CarState, spec: CarSpec, cop: CarState, dt: number): { car: CarState; impact: number };
  /** The player's car against the roadblock. */
  touch(car: CarState, spec: CarSpec): { car: CarState; closing: number } | null;
}

export function createGear(): Gear {
  let strip: Strip | null = null;
  let block: readonly CarState[] = [];
  let stood = 0, reached = false;
  let wait: Readonly<Record<GearKind, number>> = { spikes: FIRST, roadblock: FIRST };
  let burst = false, helped = false;

  /** Pushes the first parked cruiser it overlaps, and says what that did to the car. */
  function shove(car: CarState, spec: CarSpec) {
    for (const [i, unit] of block.entries()) {
      const hit = bump(spec, car, PATROL.spec, unit);
      if (!hit) continue;
      block = block.map((other, j) => (j === i ? { ...other, ...hit.other } : other));
      return { car: hit.car, closing: hit.closing };
    }
    return null;
  }

  return {
    get strip() { return strip; },
    get block() { return block; },
    get wait() { return wait; },
    get burst() { return burst; },
    get helped() { return helped; },
    call(kind, suspect, ahead) {
      if (wait[kind] > 0) return false;
      const [seconds, least] = LEAD[kind];
      const at = ahead(Math.max(least, speedOf(suspect) * seconds));
      if (!at) return false;
      const { kerb } = PROFILES[at.road.cls];
      wait = { ...wait, [kind]: COOLDOWN[kind] };
      if (kind === 'spikes') {
        // Its own half of the road and a little over the line.
        const middle = (kerb - 1.5) / 2;
        strip = { ...beside(at, middle), heading: at.heading, halfLength: SPIKE_DEPTH / 2, halfWidth: (kerb + 1.5) / 2, age: 0 };
        return true;
      }
      stood = 0;
      reached = false;
      const wide = at.road.cls === 'local' ? [-2.4, 2.8] : at.road.cls === 'arterial' ? [1.6, 6.2] : [2.6, 8];
      block = wide.map((offset, i) => carAt(PATROL.spec, { ...beside(at, offset, i * 2.5), heading: at.heading + (i ? -1.15 : 1.15) }));
      return true;
    },
    step(suspect, spec, cop, dt) {
      wait = { spikes: Math.max(0, wait.spikes - dt), roadblock: Math.max(0, wait.roadblock - dt) };
      burst = false;
      let car = suspect;
      if (strip) {
        burst = !car.flat && onSpikes(spec, car, strip);
        if (burst) { car = { ...car, flat: TORN }; helped = true; }
        // An officer pulls it in once the suspect is over it, before the cruiser arrives.
        strip = burst || strip.age > STRIP_LIFE ? null : { ...strip, age: strip.age + dt };
      }
      block = block.map((unit) => stepCar(unit, HELD, settings, dt).car);
      const [first] = block;
      if (first) {
        const far = [cop, suspect].every((c) => Math.hypot(first.x - c.x, first.z - c.z) > FAR);
        stood += dt;
        reached ||= !far;
        if (far && (reached || stood > BLOCK_LIFE)) block = [];
      }
      const hit = shove(car, spec);
      if (hit && hit.closing > 3) helped = true;
      return hit ? { car: hit.car, impact: hit.closing } : { car, impact: 0 };
    },
    touch: shove,
  };
}
