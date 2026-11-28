/**
 * Overhead sign gantries where the highway is wide: where to put them, and the
 * steel truss itself. The sign faces are painted in `gantrySigns.ts`.
 */
import { CHUNK_LENGTH } from '../chunkTypes';
import type { Kit } from '../landmarks/kit';
import { S } from '../landmarks/surfaces';
import { laneCount } from '../lanes';
import { onBridge } from '../terrain';
import { townWeight } from '../towns';
import { tunnelCover } from '../tunnels';
import { alongRoad, spot } from './frame';

export const GANTRY_STEP = 650;
/** Narrow-road offsets of the two legs, outside both barriers. */
export const LEG_LAND = -9.4;
export const LEG_SEA = 8.4;
/** Underside of the truss above the road. */
export const CLEARANCE = 6.2;
const DEPTH = 1.3;

export interface Gantry {
  readonly s: number;
  /** Full-width lanes each way under it. */
  readonly lanes: 2 | 3;
  /** Which of the place-name boards it carries. */
  readonly board: number;
}

const steady = (s: number): number => {
  const n = laneCount(s);
  return Math.abs(n - Math.round(n)) < 0.01 ? Math.round(n) : 0;
};

/** Where in each step a gantry may stand, tried in turn. */
const OFFSETS = [230, 280, 330, 380, 430, 480, 530, 580];

/** The gantry in the `k`th step of road, where the road is wide and steady for a good way either side. */
export function gantryAt(k: number): Gantry | null {
  for (const offset of OFFSETS) {
    const s = k * GANTRY_STEP + offset;
    const lanes = steady(s);
    if (lanes < 2) continue;
    let ok = townWeight(s) === 0 && tunnelCover(s) === 0;
    for (let d = -60; d <= 60 && ok; d += 20) ok = steady(s + d) === lanes && !onBridge(s + d);
    if (ok) return { s, lanes: lanes as 2 | 3, board: ((k % 4) + 4) % 4 };
  }
  return null;
}

export function gantriesBetween(from: number, to: number): Gantry[] {
  const out: Gantry[] = [];
  for (let k = Math.floor(from / GANTRY_STEP) - 1; k <= Math.floor(to / GANTRY_STEP) + 1; k++) {
    const g = gantryAt(k);
    if (g && g.s >= from && g.s < to) out.push(g);
  }
  return out;
}

/** A lattice leg: four posts with cross bracing, on a concrete footing. */
function leg(kit: Kit, height: number): void {
  kit.box(S.concrete, [1.3, 0.9, 1.9], [0, -0.7, 0]);
  const half = 0.32;
  const corners = [[-half, -0.6], [half, -0.6], [half, 0.6], [-half, 0.6]] as const;
  for (const [x, z] of corners) kit.bar(S.galvanised, [x, 0, z], [x, height, z], 0.07, 6);
  kit.fine(() => {
    for (let y = 0; y < height - 0.8; y += 1.2) {
      kit.bar(S.galvanised, [-half, y, -0.6], [-half, y + 1.2, 0.6], 0.03, 4);
      kit.bar(S.galvanised, [half, y, 0.6], [half, y + 1.2, -0.6], 0.03, 4);
      kit.bar(S.galvanised, [-half, y + 0.6, 0.6], [half, y + 1.2, 0.6], 0.03, 4);
      kit.bar(S.galvanised, [half, y + 0.6, -0.6], [-half, y + 1.2, -0.6], 0.03, 4);
    }
  });
}

/**
 * The gantry in chunk-local space. Built in its own frame: +X across the
 * road towards the sea, +Z down the road; it is straight, the road nearly so.
 */
export function gantry(kit: Kit, s0: number, g: Gantry): void {
  const land = spot(s0, g.s, LEG_LAND);
  const sea = spot(s0, g.s, LEG_SEA);
  const span = Math.hypot(sea[0] - land[0], sea[2] - land[2]);
  const centre = spot(s0, g.s, (LEG_LAND + LEG_SEA) / 2);
  // The road's centre line, not the legs' midpoint, sets the height.
  const top = CLEARANCE + DEPTH;
  kit.group({ at: [centre[0], centre[1], centre[2]], turn: [0, alongRoad(g.s) - Math.PI / 2, 0] }, () => {
    // In this frame +Z runs across the road towards the sea.
    for (const z of [-span / 2, span / 2]) {
      kit.group({ at: [0, 0, z], turn: [0, Math.PI / 2, 0] }, () => leg(kit, top + 0.3));
    }
    for (const [x, y] of [[-0.45, CLEARANCE], [0.45, CLEARANCE], [-0.45, top], [0.45, top]] as const) {
      kit.bar(S.galvanised, [x, y, -span / 2 - 0.4], [x, y, span / 2 + 0.4], 0.09, 6);
    }
    kit.fine(() => {
      for (let z = -span / 2; z < span / 2 - 0.5; z += 1.3) {
        for (const x of [-0.45, 0.45]) kit.bar(S.galvanised, [x, CLEARANCE, z], [x, top, z + 1.3], 0.035, 4);
        kit.bar(S.galvanised, [-0.45, top, z], [0.45, top, z + 1.3], 0.03, 4);
      }
    });
  });
}

/** The chunk a gantry's model belongs to. */
export const gantryChunk = (g: Gantry): number => Math.floor(g.s / CHUNK_LENGTH);
