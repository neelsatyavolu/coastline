/** Gulls standing on guardrail posts, and their escape when a car arrives. */
import { smoothstep, TAU } from '../../../core/math';
import { randomStream } from '../../../core/noise';
import { roadSurfaceOffset, roadY } from '../../road';
import { STEEL_RAIL_U } from '../../structures';
import { onBridge } from '../../terrain';
import { headingYaw, type Pose } from './flight';

export const PERCH_CELL = 150;
/** Guardrail posts stand every 2.4 m; their tops sit this far above the road. */
const POST_SPACING = 2.4;
const POST_TOP = 0.77;
/** Metres ahead at which an approaching car puts the birds up. */
export const FLUSH_RANGE = 34;
export const FLIGHT_SECONDS = 13;

export interface Perch {
  readonly s: number;
  readonly u: number;
  readonly y: number;
  readonly facing: number;
  readonly seed: number;
}

export function perches(cell: number): readonly Perch[] {
  const random = randomStream(cell * 6151 + 97);
  if (random() > 0.5) return [];
  const first = Math.floor(((cell + random() * 0.7) * PERCH_CELL) / POST_SPACING);
  const count = 1 + Math.floor(random() * 4);
  let post = first;
  return Array.from({ length: count }, () => {
    post += 1 + Math.floor(random() * 2.5);
    const s = post * POST_SPACING;
    return {
      s,
      u: STEEL_RAIL_U + 0.12,
      y: roadY(s) + roadSurfaceOffset(s, STEEL_RAIL_U + 0.12) + POST_TOP,
      facing: random() * TAU,
      seed: random() * 100,
    };
  }).filter((p) => !onBridge(p.s));
}

/** The path of a gull that left its post `since` seconds ago, away to the sea. */
export function flushPose(perch: Perch, since: number, out: Pose): Pose {
  const along = ((perch.seed % 7) - 3) * 1.1;
  const seaward = 1.5 + (perch.seed % 3);
  const ease = (since * since) / (since + 1.2);
  out.s = perch.s + along * ease;
  out.u = perch.u + seaward * ease;
  out.y = perch.y + 4.2 * ease - 0.12 * ease * ease + Math.sin(since * 2) * 0.15;
  out.yaw = headingYaw(out.s, along, seaward);
  out.bank = Math.sin(since * 0.9 + perch.seed) * 0.28 * smoothstep(1, 3, since);
  out.pitch = 0.45 * (1 - smoothstep(0.3, 3.5, since));
  out.beat = 1 - 0.75 * smoothstep(4, 8, since);
  out.phase = since * 3.6 * TAU + perch.seed;
  return out;
}
