/** Which parts of the hills hold moisture and trees. */
import { smoothstep } from '../../core/math';
import { ridged2 } from '../../core/noise';
import { creekS } from '../geology/coast';
import { roadY } from '../road';
import { BRIDGE_SPACING, SHOULDER, bridgeInCell, coastShape, cutHeight, terrainHeight } from '../terrain';

/** 1 in the creases between inland ridges, 0 on open slopes and the sea side. */
export function gully(s: number, u: number): number {
  if (u >= 0) return 0;
  const d = Math.max(0, -u - SHOULDER);
  // The same ridge field that raises the hills in terrain.ts.
  return smoothstep(0.6, 0.34, ridged2(s / 210 + d / 900, d / 150, 4, 45)) * smoothstep(8, 40, d);
}

/** True on the steep rock face cut into the hill, `d` metres inland of the shoulder. */
export function onCutFace(s: number, d: number): boolean {
  const cut = cutHeight(s);
  return cut > 1.4 && d > 3.4 && d < 6.4 + cut * 0.65;
}

/** The creek bed bottoms out just above the tide. */
export const CANYON_FLOOR = 1.25;
export const DECK_CLEAR = 8;
/** Half width of the wet channel nothing roots in. */
const CHANNEL = 2.3;
/** Steepest rise, in metres over `STEP`, that holds soil. */
const SOIL_RISE = 1.4;
const STEP = 1.2;

/** Metres along the road from (s, u) to the creek of the nearest canyon. */
export const creekDistance = (s: number, u: number): number =>
  Math.abs(s - creekS(bridgeInCell(Math.floor(s / BRIDGE_SPACING)).centre, u));

/** Whether plants can root here in a creek canyon: its floor and gentle walls, out of the water. */
export function canyonGround(s: number, u: number): boolean {
  if (creekDistance(s, u) < CHANNEL) return false;
  if (u > SHOULDER + coastShape(s).bluff - 0.5) return false;
  const height = terrainHeight(s, u);
  if (height < CANYON_FLOOR) return false;
  // Near and under the deck, only the ground far below it is planted.
  if (Math.abs(u) < SHOULDER + 4 && roadY(s) - height < DECK_CLEAR) return false;
  return [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]].every(([along, across]) =>
    Math.abs(terrainHeight(s + along!, u + across!) - height) < SOIL_RISE);
}
