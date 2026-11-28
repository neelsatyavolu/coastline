/** Deterministic spots for the animals in a ranch's paddock and front meadow. */
import { randomStream } from '../../core/noise';
import type { Animal } from './models';
import { PADDOCK } from './models/ranch';

export interface Beast {
  /** Ranch-local position. */
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
}

/** Keeps animals out of the trough, tank, windpump and truck. */
const BLOCKED: ReadonlyArray<readonly [number, number, number]> = [
  [12.5, 3.6, 2.2], [17.5, 8, 2.8], [14.5, 12, 3], [-6.5, 6.5, 3.6],
];

const WANTED: ReadonlyArray<readonly [Animal, number, number]> = [
  ['cow', 6, 1], ['horse', 2, 1.05], ['sheep', 8, 0.58],
];

export function herd(seed: number): Record<Animal, Beast[]> {
  const random = randomStream(seed * 313 + 5);
  const taken: Array<readonly [number, number, number]> = [...BLOCKED];
  const out: Record<Animal, Beast[]> = { cow: [], horse: [], sheep: [] };
  for (const [kind, count, scale] of WANTED) {
    // Sheep keep to the meadow by the road; the larger stock stay penned.
    const area = kind === 'sheep'
      ? { x0: -2, x1: 10, z0: 8.4, z1: 15 }
      : { x0: PADDOCK.x0 + 1.5, x1: PADDOCK.x1 - 1.5, z0: PADDOCK.z0 + 1.5, z1: PADDOCK.z1 - 1.5 };
    for (let tries = 0; tries < 80 && out[kind].length < count; tries++) {
      const x = area.x0 + random() * (area.x1 - area.x0);
      const z = area.z0 + random() * (area.z1 - area.z0);
      const size = scale * (0.9 + random() * 0.18);
      const room = 1.35 * size;
      if (taken.some(([tx, tz, r]) => Math.hypot(x - tx, z - tz) < r + room)) continue;
      taken.push([x, z, room]);
      out[kind].push({ x, z, yaw: random() * Math.PI * 2, scale: size });
    }
  }
  return out;
}
