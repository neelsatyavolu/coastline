/** Keeps the people near the driver going and draws them. */
import * as THREE from 'three';
import type { Mover } from '../../police/people';
import { LEAP_TIME, SHAKEN } from '../../police/people';
import { createFigures, type Pose } from './figures';
import { KERB, type Town } from './layout';
import { beats, setOut, stepWalker, type Beat, type Walker } from './walkers';

/** People come out this near the driver and go in this far off, m. */
const NEAR = 260;
const FAR = 300;
const MOST = 96;
/** Seconds between looks for who is near. */
const LOOK = 0.5;
/** Metres of a full stride for each m/s, on top of the least. */
const STRIDE = [0.75, 0.55] as const;
/** The share still out in the dead of night. */
const NIGHT_OWLS = 0.35;

function poseOf(w: Walker): Pose {
  const { mode, t, x, z, heading, beat } = w;
  const base = { x, z, y: KERB, heading, look: beat.look, phase: 0, swing: 0, lean: 0, crouch: 1 };
  if (mode === 'leap') {
    const k = Math.min(1, t / LEAP_TIME);
    return { ...base, y: KERB + Math.sin(k * Math.PI) * 0.75, phase: 1.3, swing: 1, lean: Math.sin(k * Math.PI) * 0.7 };
  }
  // Down on the grass, then up again.
  if (mode === 'shaken') return { ...base, y: 0, crouch: 0.6 + 0.4 * Math.max(0, (t - SHAKEN + 0.5) / 0.5), lean: 0.25 * Math.max(0, 1 - t / SHAKEN) };
  if (mode === 'stare') return base;
  const pace = mode === 'back' ? 1.4 : beat.pace;
  const jog = pace > 2;
  return { ...base, phase: w.walked / (STRIDE[0] + STRIDE[1] * pace) * Math.PI * 2, swing: jog ? 0.75 : 0.42, lean: jog ? 0.12 : 0.02 };
}

/** The dog trots ahead on the grass side of its owner. */
function dogOf(w: Walker, pose: Pose): Pose {
  const sin = Math.sin(w.heading), cos = Math.cos(w.heading);
  const side = w.beat.side * w.way * 0.42;
  const walking = w.mode === 'walk' || w.mode === 'back';
  return {
    ...pose, x: w.x + sin * 0.9 + cos * side, z: w.z - cos * 0.9 + sin * side, y: w.mode === 'leap' ? pose.y : KERB,
    phase: pose.phase * 2.1, swing: walking ? 0.5 : pose.swing * 0.5, lean: 0, crouch: 1,
  };
}

export interface Crowd {
  readonly group: THREE.Group;
  /** Moves everyone; returns how many the player has just made jump. `dark` is 0 by day and 1 at night. */
  update(x: number, z: number, cars: readonly Mover[], dt: number, dark: number): number;
  clear(): void;
  /** For looking at them from a script. */
  readonly walkers: readonly Walker[];
}

export function createCrowd(t: Town): Crowd {
  const all = beats(t);
  const { people, dogs } = createFigures(MOST);
  const group = new THREE.Group();
  group.add(people.mesh, dogs.mesh);
  let walkers: readonly Walker[] = [];
  let wait = 0;

  const near = (x: number, z: number, dark: number): readonly Walker[] => {
    const kept = walkers.filter((w) => Math.hypot(w.x - x, w.z - z) < FAR);
    const out = new Set(kept.map((w) => w.beat.id));
    const awake = 1 - (1 - NIGHT_OWLS) * dark;
    const coming = (b: Beat) => !out.has(b.id) && Math.hypot(b.x - x, b.z - z) < NEAR && (b.look * 7.3) % 1 < awake;
    return [...kept, ...all.filter(coming).map(setOut)].slice(0, MOST);
  };

  return {
    group,
    get walkers() { return walkers; },
    update(x, z, cars, dt, dark) {
      wait -= dt;
      if (wait <= 0) {
        wait = LOOK;
        walkers = near(x, z, dark);
      }
      let forced = 0;
      if (dt > 0) {
        walkers = walkers.map((w) => {
          const step = stepWalker(w, cars, Math.min(dt, 0.05));
          if (step.forced) forced++;
          return step.walker;
        });
      }
      const poses = walkers.map(poseOf);
      people.draw(poses);
      dogs.draw(walkers.flatMap((w, i) => (w.beat.dog ? [dogOf(w, poses[i]!)] : [])));
      return forced;
    },
    clear() {
      walkers = [];
      wait = 0;
    },
  };
}
