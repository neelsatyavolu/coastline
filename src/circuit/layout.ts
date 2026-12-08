/**
 * The circuit: Punta Brava, 4.5 km in rolling grassland, raced clockwise
 * from the line on the main straight. Corners, in order: a heavy-braking right
 * at the end of the straight, a left kink into esses that climb to the top of
 * the lap, a fast right over the crest, a tight hairpin, a flowing infield, a
 * chicane down the east side and a long double-apex right onto the straight.
 */
import { buildTrack, type LayoutPoint, type Track } from './track';

/** Plan points in metres, x east and y north, with the track's height. */
export const LAYOUT: readonly LayoutPoint[] = [
  // Main straight, heading north.
  { x: 0, y: -150, h: 10 },
  { x: 0, y: 200, h: 10 },
  { x: 0, y: 480, h: 11 },
  // Turn 1: heavy braking into a tight right.
  { x: 8, y: 560, h: 11 },
  { x: 45, y: 600, h: 11 },
  { x: 110, y: 605, h: 12 },
  // A fast left kink, then the esses climbing north.
  { x: 230, y: 640, h: 13 },
  { x: 300, y: 720, h: 15 },
  { x: 290, y: 810, h: 17 },
  { x: 340, y: 890, h: 18 },
  { x: 440, y: 925, h: 18 },
  // Long fast right over the top of the hill.
  { x: 620, y: 945, h: 17 },
  { x: 800, y: 925, h: 14 },
  // The hairpin: round to head back west.
  { x: 930, y: 900, h: 12 },
  { x: 985, y: 855, h: 12 },
  { x: 975, y: 800, h: 12 },
  { x: 920, y: 790, h: 12 },
  // Downhill into the infield: a left, then a right.
  { x: 780, y: 770, h: 10 },
  { x: 650, y: 720, h: 8 },
  { x: 590, y: 640, h: 7 },
  { x: 620, y: 540, h: 7 },
  { x: 720, y: 470, h: 7 },
  // Out to the east side and the chicane, heading south.
  { x: 880, y: 430, h: 6 },
  { x: 950, y: 350, h: 6 },
  { x: 950, y: 275, h: 6 },
  { x: 982, y: 205, h: 6 },
  { x: 950, y: 135, h: 6 },
  { x: 950, y: 60, h: 7 },
  // Fast double-apex right, back west to the straight.
  { x: 900, y: -100, h: 8 },
  { x: 760, y: -220, h: 9 },
  { x: 540, y: -280, h: 10 },
  { x: 300, y: -300, h: 10 },
  { x: 110, y: -290, h: 10 },
  { x: 20, y: -240, h: 10 },
];

export const HALF_WIDTH = 7;
/** The tyre walls, this far either side of the centre line. */
export const WALL = 22;

let built: Track | null = null;

/** The circuit, built once. */
export function circuit(): Track {
  built ??= buildTrack(LAYOUT, { halfWidth: HALF_WIDTH, wall: WALL });
  return built;
}
