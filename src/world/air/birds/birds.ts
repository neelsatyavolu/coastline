/** Chooses which birds are around the car each frame and places them. */
import * as THREE from 'three';
import type { FrameContext } from '../../../game/feature';
import { createFlock } from './birdMesh';
import {
  BIRDS_PER_SKEIN, GULL_CELL, PELICANS_PER_LINE, PELICAN_FAMILIES, emptyPose, gullFlock, gullPose,
  pelicanLine, pelicanPose, skeinIndex, skeinPose, type GullFlock,
} from './flight';
import { FLIGHT_SECONDS, FLUSH_RANGE, PERCH_CELL, flushPose, perches, type Perch } from './perches';
import { GULL, PELICAN, PERCHED_GULL } from './species';

export interface Birds {
  readonly group: THREE.Group;
  update(frame: FrameContext): void;
}

/** A small cache of per-cell results, so nothing is rebuilt every frame. */
function cached<T>(make: (cell: number) => T): (cell: number) => T {
  const store = new Map<number, T>();
  return (cell) => {
    let value = store.get(cell);
    if (value === undefined) {
      if (store.size > 64) store.clear();
      value = make(cell);
      store.set(cell, value);
    }
    return value;
  };
}

export function createBirds(): Birds {
  const gulls = createFlock(GULL, 96);
  const standing = createFlock(PERCHED_GULL, 24);
  const pelicans = createFlock(PELICAN, 40);
  const group = new THREE.Group().add(gulls.mesh, standing.mesh, pelicans.mesh);
  const flockAt = cached<GullFlock | null>(gullFlock);
  const perchesAt = cached<readonly Perch[]>(perches);
  /** When each disturbed perch was left, keyed by its distance down the road. */
  const flushed = new Map<number, number>();
  const pose = emptyPose();

  const circling = ({ time, carS, originS, quality }: FrameContext): void => {
    const last = Math.floor((carS + (quality === 'low' ? 450 : 900)) / GULL_CELL);
    for (let cell = Math.floor((carS - 250) / GULL_CELL); cell <= last; cell++) {
      const flock = flockAt(cell);
      if (!flock) continue;
      for (const bird of flock.birds) gulls.add(gullPose(flock, bird, time, pose), originS, 1.12);
    }
  };

  const perched = ({ time, carS, originS }: FrameContext): void => {
    const last = Math.floor((carS + 260) / PERCH_CELL);
    for (let cell = Math.floor((carS - 120) / PERCH_CELL); cell <= last; cell++) {
      for (const perch of perchesAt(cell)) {
        let left = flushed.get(perch.s);
        const gap = perch.s - carS;
        if (left === undefined && gap < FLUSH_RANGE + (perch.seed % 9) && gap > -6) {
          left = time + (perch.seed % 1) * 0.35;
          flushed.set(perch.s, left);
        }
        if (left === undefined || time < left) {
          pose.s = perch.s;
          pose.u = perch.u;
          pose.y = perch.y;
          pose.yaw = perch.facing + Math.sin(time * 0.4 + perch.seed) * 0.25;
          // A bob of the head and body now and then.
          pose.pitch = Math.max(0, Math.sin(time * 0.9 + perch.seed * 5) - 0.8) * -1.1;
          pose.bank = pose.beat = pose.phase = 0;
          standing.add(pose, originS, 1.05);
        } else if (time - left < FLIGHT_SECONDS) {
          gulls.add(flushPose(perch, time - left, pose), originS, 1.05);
        }
      }
    }
    // Birds come back once the car is well away.
    for (const s of flushed.keys()) if (Math.abs(s - carS) > 420) flushed.delete(s);
  };

  const lines = ({ time, carS, originS }: FrameContext): void => {
    for (const family of PELICAN_FAMILIES) {
      const nearest = pelicanLine(family, carS + 200, time);
      for (let line = nearest - 1; line <= nearest + 1; line++) {
        for (let place = 0; place < PELICANS_PER_LINE; place++) {
          pelicanPose(family, line, place, time, pose);
          if (pose.s < carS - 220 || pose.s > carS + 750) continue;
          pelicans.add(pose, originS, 1.15);
        }
      }
    }
    const skein = skeinIndex(carS + 600, time);
    for (let place = 0; place < BIRDS_PER_SKEIN; place++) {
      gulls.add(skeinPose(skein, place, time, pose), originS, 1.7);
    }
  };

  return {
    group,
    update(frame) {
      gulls.begin();
      standing.begin();
      pelicans.begin();
      perched(frame);
      circling(frame);
      lines(frame);
      gulls.commit();
      standing.commit();
      pelicans.commit();
    },
  };
}
