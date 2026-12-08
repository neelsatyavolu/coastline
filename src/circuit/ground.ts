/** The circuit as the car physics sees it: walls, kerbs, grass run-off and slope. */
import type { Corridor } from '../car/barriers';
import { initialDrivetrain } from '../car/drivetrain';
import type { CarState, Ground } from '../car/physics';
import type { CarSpec } from '../car/catalog/types';
import { smoothstep } from '../core/math';
import { runoffAt, runoffMap } from './runoff';
import { gradeAt, headingAt, pointAt, sampleAt, trackCoords, wrapS, type Track } from './track';

/** Width of the kerbs outside the asphalt, m. */
export const KERB = 1.4;

/** Kerbs line the track where a corner this sharp is near, 1/m, within this distance, m. */
const KERB_BEND = 1 / 320;
const KERB_REACH = 30;

/** 1 at each sample with kerbs either side, else 0. */
export function kerbs(track: Track): Uint8Array {
  const out = new Uint8Array(track.count);
  const reach = Math.round(KERB_REACH / (track.length / track.count));
  for (let i = 0; i < track.count; i++) {
    for (let d = -reach; d <= reach && !out[i]; d++) {
      if (Math.abs(track.curvature[(i + d + track.count) % track.count]!) > KERB_BEND) out[i] = 1;
    }
  }
  return out;
}

/** How much each run-off slows a car, as a share of the coast's rough verge. */
const RUNOFF_DRAG = { paved: 0, grass: 0.75, gravel: 1.6 } as const;

export function circuitGround(track: Track): Ground {
  const kerbed = kerbs(track);
  const runoff = runoffMap(track);
  const spacing = track.length / track.count;
  const corridor: Corridor = {
    coords: (x, z) => trackCoords(track, x, z),
    heading: (s) => headingAt(track, s),
    right: (s) => sampleAt(track, track.wallRight, s),
    left: (s) => -sampleAt(track, track.wallLeft, s),
  };
  return {
    corridor,
    offroad: (s, u) => {
      const beyond = smoothstep(track.halfWidth + KERB, track.halfWidth + KERB + 1.5, Math.abs(u));
      if (beyond === 0) return 0;
      const kind = runoffAt(runoff, Math.floor(wrapS(track, s) / spacing) % track.count, u);
      return beyond * RUNOFF_DRAG[kind];
    },
    grade: (s) => gradeAt(track, s),
    // Where there is no kerb, no tyre is ever on a strip.
    strip: (s) => (kerbed[Math.floor(wrapS(track, s) / spacing) % track.count] ? track.halfWidth + KERB / 2 : 1e6),
  };
}

/** Height of the ground under a point: the track is level across, and so is its run-off. */
export const groundHeight = (track: Track) => (x: number, z: number): number =>
  sampleAt(track, track.y, trackCoords(track, x, z).s);

/** True when the whole car, all four corners, is beyond a white line: it has left the track. */
export function beyondLines(track: Track, spec: CarSpec, car: CarState): boolean {
  const fx = Math.sin(car.heading);
  const fz = -Math.cos(car.heading);
  for (const along of [-spec.halfLength, spec.halfLength]) {
    for (const across of [-spec.halfWidth, spec.halfWidth]) {
      const x = car.x + fx * along - fz * across;
      const z = car.z + fz * along + fx * across;
      if (Math.abs(trackCoords(track, x, z).u) <= track.halfWidth) return false;
    }
  }
  return true;
}

/** A car at rest at `s`, `u` across, facing the way of racing. */
export function placed(track: Track, s: number, u: number): CarState {
  const { x, z } = pointAt(track, s, u);
  return {
    x, z, heading: headingAt(track, s), vf: 0, vr: 0, yawRate: 0,
    steerPosition: 0, steerAngle: 0, throttle: 0, brake: 0, wheelSpin: 0, rearRelease: 0,
    drivetrain: initialDrivetrain, accelForward: 0, accelRight: 0,
  };
}
