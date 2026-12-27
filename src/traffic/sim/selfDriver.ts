/** Gets the self-driving car past traffic, in whichever way its style drives. */
import type { CarSpec } from '../../car/catalog/types';
import type { DriveStyle } from '../../car/driveStyle';
import type { CarState } from '../../car/physics';
import { wrapAngle } from '../../core/math';
import type { AutopilotPass } from '../../game/autopilotPass';
import { roadHeading } from '../../world/road';
import { createOvertaker } from './overtake';
import type { Vehicle } from './state';
import { createThreader } from './thread/thread';
import { playerOn } from './traffic';

/** Turned further than this from the road, a car has first to be got straight again, radians. */
const ASTRAY = 1.1;

export interface SelfDriver {
  /** Once a physics step; null to keep to its lane. `others` are vehicles that are not ordinary traffic. */
  plan(car: CarState, spec: CarSpec, vehicles: readonly Vehicle[], others: readonly Vehicle[], style: DriveStyle, dt: number): AutopilotPass | null;
  /** Which way a pass has just begun, until the next call: for the cameras. */
  readonly began: -1 | 0 | 1;
  reset(): void;
}

export function createSelfDriver(): SelfDriver {
  const overtaker = createOvertaker();
  const threader = createThreader();
  let began: -1 | 0 | 1 = 0;
  let threading = false;
  return {
    get began() { return began; },
    plan(car, spec, vehicles, others, style, dt) {
      const me = { ...playerOn(car, spec), push: style.push };
      const threads = style.threads === true && Math.abs(wrapAngle(car.heading - roadHeading(me.s))) < ASTRAY;
      if (threads !== threading) {
        overtaker.reset();
        threader.reset();
        threading = threads;
      }
      const through = threads ? threader.plan(car, spec, me, vehicles, others, style, dt) : null;
      if (through) {
        const { line, throttle, brake, u } = through;
        began = threader.began;
        return { u, drive: { line, throttle, brake } };
      }
      const plan = overtaker.plan(me, others.length > 0 ? vehicles.concat(others) : vehicles, style, dt);
      began = overtaker.began;
      return plan;
    },
    reset() {
      overtaker.reset();
      threader.reset();
      began = 0;
    },
  };
}
