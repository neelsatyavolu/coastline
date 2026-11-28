/**
 * The petrol station's forecourt, laid on the ground itself so it follows the
 * road's grade and bend: asphalt with a concrete pad under the canopy, a
 * driveway running into the verge and a sloped kerb dug into the grass.
 */
import type { Kit, Point, Pose } from '../landmarks/kit';
import { Layer, S, type Surface } from '../landmarks/surfaces';
import { sceneX } from '../lanes';
import { terrainHeight } from '../terrain';
import { facingRoad, upward } from './frame';

/** Sun-faded asphalt, and the weathered concrete of the pad and kerb. */
const ASPHALT: Surface = { colour: 0x716e68, layer: Layer.gravel, tile: 2.2, roughness: 0.95, metalness: 0, glow: 0 };
const PAD: Surface = { ...S.concrete, colour: 0x9d978b };
const KERB: Surface = { ...S.concrete, colour: 0x8f897d };
const PAINT: Surface = { colour: 0xd8d4c8, layer: Layer.plain, tile: 1.5, roughness: 0.7, metalness: 0, glow: 0 };

/** Narrow-road offset of the station's road edge: its local z = 0. */
const FRONT = -8.2;
/** The paving, as metres along the road from the station's middle and narrow-road offsets. */
const HALF = 22;
const NEAR = -8;
const FAR = -37;
/** Where the driveway ramp meets the road's gravel verge. */
const VERGE = -6.9;
/** The paving stands this far above the ground. */
const LIFT = 0.04;

interface Rect {
  readonly along: readonly [number, number];
  /** Offsets from the road side to the far side. */
  readonly across: readonly [number, number];
}

type At = (x: number, v: number, lift: number) => Point;

/** A rectangle draped over the ground in pieces no longer than a few metres. */
function drape(kit: Kit, at: At, { along: [a, b], across: [near, far] }: Rect, lift: number, surface: Surface): void {
  const columns = Math.ceil((b - a) / 4);
  const rows = Math.max(1, Math.ceil(Math.abs(far - near) / 4));
  for (let i = 0; i < columns; i++) {
    const [p, q] = [a + ((b - a) * i) / columns, a + ((b - a) * (i + 1)) / columns];
    for (let j = 0; j < rows; j++) {
      const [v, w] = [near + ((far - near) * j) / rows, near + ((far - near) * (j + 1)) / rows];
      upward(kit, surface, [at(p, v, lift), at(q, v, lift), at(q, w, lift), at(p, w, lift)]);
    }
  }
}

/** A sloped edge from the paving at `inner` down to `outer`, both given as `[along, offset]`. */
function slope(
  kit: Kit, at: At, inner: readonly [readonly [number, number], readonly [number, number]],
  outer: readonly [readonly [number, number], readonly [number, number]], sink: number, surface: Surface,
): void {
  const steps = 10;
  const between = (ends: typeof inner, t: number): readonly [number, number] =>
    [ends[0][0] + (ends[1][0] - ends[0][0]) * t, ends[0][1] + (ends[1][1] - ends[0][1]) * t];
  for (let i = 0; i < steps; i++) {
    const [p, q] = [between(inner, i / steps), between(inner, (i + 1) / steps)];
    const [r, t] = [between(outer, i / steps), between(outer, (i + 1) / steps)];
    upward(kit, surface, [at(p[0], p[1], LIFT), at(q[0], q[1], LIFT), at(t[0], t[1], -sink), at(r[0], r[1], -sink)]);
  }
}

/** The forecourt of the station whose middle is at distance `centre`, in the chunk at `s0`. */
export function forecourt(kit: Kit, s0: number, centre: number): void {
  const at: At = (x, v, lift) => [sceneX(centre + x, v), terrainHeight(centre + x, v) + lift, -(centre + x - s0)];
  drape(kit, at, { along: [-HALF, HALF], across: [NEAR, FAR] }, LIFT, ASPHALT);
  drape(kit, at, { along: [-13, 13], across: [FRONT - 2, FRONT - 16] }, LIFT + 0.025, PAD);
  kit.fine(() => {
    for (let x = -3; x <= 9; x += 2.8) {
      drape(kit, at, { along: [x - 0.06, x + 0.06], across: [FRONT - 16.7, FRONT - 21.3] }, LIFT + 0.015, PAINT);
    }
  });
  // The driveway runs down into the road's verge; the other three sides are kerbed.
  slope(kit, at, [[-HALF, NEAR], [HALF, NEAR]], [[-HALF, VERGE], [HALF, VERGE]], 0.05, ASPHALT);
  slope(kit, at, [[-HALF, FAR], [HALF, FAR]], [[-HALF - 0.5, FAR - 0.5], [HALF + 0.5, FAR - 0.5]], 0.12, KERB);
  for (const side of [-1, 1]) {
    const x = side * HALF;
    slope(kit, at, [[x, NEAR], [x, FAR]], [[x + side * 0.5, NEAR], [x + side * 0.5, FAR - 0.5]], 0.12, KERB);
  }
}

/** Where the station's buildings stand: on the plane of the ground under the paving. */
export function stationPose(s0: number, centre: number): Pose {
  const ground = (x: number, v: number): number => terrainHeight(centre + x, v);
  const middle = FRONT - 10;
  const grade = (ground(13, middle) - ground(-13, middle)) / 26;
  /** Rise for each metre away from the road. */
  const fall = (ground(0, middle - 10) - ground(0, middle + 8)) / 18;
  const front = ground(0, middle) - fall * 10;
  return {
    at: [sceneX(centre, FRONT), front + LIFT, -(centre - s0)],
    turn: [Math.atan(fall), facingRoad(centre), Math.atan(grade)],
  };
}
