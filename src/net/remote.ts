/**
 * Where another player's car is at any moment: the last pose heard, carried
 * forward by its speed from when it was sent, with corrections eased in. Send
 * times come from the sender's own clock, so uneven delivery does not show.
 */
import { clamp, wrapAngle } from '../core/math';
import type { Pose } from './protocol';

/** Longest a pose is carried forward, seconds. */
const REACH = 0.3;
/** Silent this long, a car stops being solid; this much longer, it is not shown. */
export const GHOST_AFTER = 1;
export const GONE_AFTER = 10;
/** How fast a correction is eased in, 1/s. */
const EASE = 10;
/** Corrections beyond this are a teleport, metres. */
const SNAP = 8;
/** How much the fastest delivery seen is allowed to age with each pose, s. */
const DRIFT = 0.0005;
/** Largest change of speed believed from two poses, m/s². */
const MOST_ACCEL = 15;
/** Longest a knock overrides what is heard, and slack on top of the round trip, s. */
const LONGEST_HOLD = 0.4;
const HOLD_SLACK = 0.05;

export interface Knock {
  readonly x: number;
  readonly z: number;
  readonly vf: number;
  readonly vr: number;
  readonly yawRate: number;
}

export interface Remote {
  /** The latest pose heard, as sent. */
  readonly last: Pose | null;
  /** The car at this time, in seconds on this browser's clock; null before anything is heard. */
  at(now: number): Pose | null;
  visible(now: number): boolean;
  solid(now: number): boolean;
  /** A pose arriving now, from a sender whose messages take `delay` seconds. */
  push(pose: Pose, now: number, delay: number): void;
  /** Moves it and changes its speed at once, after a hit, until its driver has felt it. */
  knock(change: Knock, now: number): void;
}

/** The pose being carried forward: from `start`, local seconds, speeding up by `accel`. */
interface Base { readonly pose: Pose; readonly start: number; readonly accel: number }

interface Offset { readonly x: number; readonly z: number; readonly heading: number; readonly since: number }

const NONE: Offset = { x: 0, z: 0, heading: 0, since: 0 };

const carried = ({ pose, start, accel }: Base, now: number): Pose => {
  const age = clamp(now - start, 0, REACH);
  // Braking stops a car; it does not send it backwards.
  const bounded = pose.vf * (pose.vf + accel * age) < 0 ? -pose.vf / age : accel;
  const vf = pose.vf + (bounded * age) / 2;
  const heading = pose.heading + (pose.yawRate * age) / 2;
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  return {
    ...pose,
    x: pose.x + (sin * vf + cos * pose.vr) * age,
    z: pose.z + (-cos * vf + sin * pose.vr) * age,
    heading: pose.heading + pose.yawRate * age,
    vf: pose.vf + bounded * age,
  };
};

export function createRemote(): Remote {
  let last: Pose | null = null;
  let base: Base | null = null;
  let off = NONE;
  let arrived = -Infinity;
  /** What to add to the sender's clock to get this one, as of the fastest delivery. */
  let clock: number | null = null;
  let way = 0;
  let held: { readonly from: number; readonly until: number } | null = null;

  const at = (now: number): Pose | null => {
    if (!base) return null;
    const pose = carried(base, now);
    const keep = Math.exp(-EASE * Math.max(0, now - off.since));
    return { ...pose, x: pose.x + off.x * keep, z: pose.z + off.z * keep, heading: pose.heading + off.heading * keep };
  };

  return {
    get last() { return last; },
    at,
    visible: (now) => now - arrived < GONE_AFTER,
    solid: (now) => last !== null && last.solid && now - arrived < GHOST_AFTER,
    push(pose, now, delay) {
      const sent = pose.at / 1000;
      const sample = now - sent;
      // A jump of a second or more is a new page or a woken machine: start over.
      clock = clock === null || Math.abs(sample - clock) > 1 ? sample : Math.min(sample, clock + DRIFT);
      way = last ? way + (delay - way) * 0.1 : delay;
      const gap = last ? sent - last.at / 1000 : 0;
      const accel = last && gap > 0.005 && gap < REACH ? clamp((pose.vf - last.vf) / gap, -MOST_ACCEL, MOST_ACCEL) : 0;
      last = pose;
      arrived = now;
      // Sent before its driver could have heard of a knock: it would undo it.
      if (held && now < held.until && sent + clock - way < held.from) return;
      const was = at(now);
      held = null;
      base = { pose, start: sent + clock - way, accel };
      const next = carried(base, now);
      const x = was ? was.x - next.x : 0;
      const z = was ? was.z - next.z : 0;
      off = was && Math.hypot(x, z) < SNAP ? { x, z, heading: wrapAngle(was.heading - next.heading), since: now } : NONE;
    },
    knock(change, now) {
      const pose = at(now);
      if (!pose) return;
      base = {
        pose: {
          ...pose, x: pose.x + change.x, z: pose.z + change.z,
          vf: pose.vf + change.vf, vr: pose.vr + change.vr, yawRate: pose.yawRate + change.yawRate,
        },
        start: now,
        accel: 0,
      };
      off = NONE;
      held = { from: now + way, until: now + Math.min(LONGEST_HOLD, 2 * way + HOLD_SLACK) };
    },
  };
}
