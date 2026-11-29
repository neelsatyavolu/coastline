/**
 * Where another player's car is now: the last pose heard, carried forward by its
 * speed and the delay on the way, with corrections eased in rather than jumped.
 */
import { wrapAngle } from '../core/math';
import type { Pose } from './protocol';

/** Longest a pose is carried forward, seconds. */
const REACH = 0.3;
/** Silent this long, a car stops being solid; this much longer, it is not shown. */
export const GHOST_AFTER = 1;
export const GONE_AFTER = 10;
/** How fast a correction is eased in, 1/s. */
const EASE = 12;
/** Corrections beyond this are a teleport, metres. */
const SNAP = 8;

export interface Knock {
  readonly x: number;
  readonly z: number;
  readonly vf: number;
  readonly vr: number;
  readonly yawRate: number;
}

export interface Remote {
  /** The car now, or null before anything is heard. */
  readonly pose: Pose | null;
  readonly visible: boolean;
  readonly solid: boolean;
  /** A new pose, sent `delay` seconds ago. */
  push(pose: Pose, delay: number): void;
  step(dt: number): void;
  /** Moves it and changes its speed at once, after a hit, until it is next heard. */
  knock(change: Knock): void;
}

const forward = (pose: Pose, seconds: number): Pose => {
  const heading = pose.heading + (pose.yawRate * seconds) / 2;
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  return {
    ...pose,
    x: pose.x + (sin * pose.vf + cos * pose.vr) * seconds,
    z: pose.z + (-cos * pose.vf + sin * pose.vr) * seconds,
    heading: pose.heading + pose.yawRate * seconds,
  };
};

const NONE = { x: 0, z: 0, heading: 0 };

export function createRemote(): Remote {
  let heard: Pose | null = null;
  /** Seconds `heard` has been carried forward. */
  let age = 0;
  let silent = 0;
  let off = NONE;

  const target = (): Pose | null => heard && forward(heard, Math.min(age, REACH));
  const shown = (): Pose | null => {
    const at = target();
    return at && { ...at, x: at.x + off.x, z: at.z + off.z, heading: at.heading + off.heading };
  };

  return {
    get pose() { return shown(); },
    get visible() { return heard !== null && silent < GONE_AFTER; },
    get solid() { return heard !== null && heard.solid && silent < GHOST_AFTER; },
    push(pose, delay) {
      const was = shown();
      heard = pose;
      age = Math.max(0, delay);
      silent = 0;
      const at = target()!;
      const x = was ? was.x - at.x : 0;
      const z = was ? was.z - at.z : 0;
      off = was && Math.hypot(x, z) < SNAP ? { x, z, heading: wrapAngle(was.heading - at.heading) } : NONE;
    },
    step(dt) {
      age += dt;
      silent += dt;
      const keep = Math.exp(-EASE * dt);
      off = { x: off.x * keep, z: off.z * keep, heading: off.heading * keep };
    },
    knock(change) {
      const at = target();
      if (!at) return;
      heard = {
        ...at, x: at.x + change.x, z: at.z + change.z,
        vf: at.vf + change.vf, vr: at.vr + change.vr, yawRate: at.yawRate + change.yawRate,
      };
      age = 0;
    },
  };
}
