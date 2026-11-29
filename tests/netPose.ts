import type { Pose } from '../src/net/protocol';

/** A whole car at rest at the origin, with `more` changed. */
export const poseOf = (more: Partial<Pose> = {}): Pose => ({
  at: 0, x: 0, z: 0, heading: 0, vf: 0, vr: 0, yawRate: 0, steer: 0, brake: 0, spin: 0, gear: 3, rpm: 5000,
  solid: true, driven: true, health: 100, score: 0, dentFront: 0, dentRear: 0, dentLeft: 0, dentRight: 0, ...more,
});
