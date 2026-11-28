/** Where rock meets water, taken from the geology that draws it. */
import { CHUNK_LENGTH } from '../chunkTypes';
import {
  archFootline, landformParts, landformsInChunk, stackWaterline, type LandformPart,
} from '../geology/landforms';
import { washRocks } from '../geology/placements';
import { lateralX, toRoadCoords } from '../road';
import { SHOULDER, terrainHeight } from '../terrain';

export interface Rock {
  readonly kind: 'stack' | 'shelf';
  readonly s: number;
  readonly x: number;
  readonly u: number;
  /** Widest radius of the rock where it meets the water. */
  readonly radius: number;
  /** Waterline radius at even bearings from +x towards +s, for irregular rocks. */
  readonly outline?: readonly number[];
}

/** Bearings at which a stack's waterline is measured. */
const BEARINGS = 32;
/** Share of a placed rock's width that is solid at sea level. */
const SHELF_SHARE = 0.36;

/** Radius of a rock at the water along `angle`, measured from +x towards +s. */
export function rockEdge(rock: Rock, angle: number): number {
  const outline = rock.outline;
  if (!outline) return rock.radius;
  const at = ((angle / (Math.PI * 2)) % 1 + 1) % 1 * outline.length;
  const i = Math.floor(at);
  const from = outline[i % outline.length]!;
  return from + (outline[(i + 1) % outline.length]! - from) * (at - i);
}

/** A stack's real footprint: lobed, and far wider at its foot than its trunk. */
function stackRock(part: LandformPart, x: number, s: number): Rock {
  // Rock bearings turn towards +s, which is -Z, so the geometry's angle is mirrored.
  const face = (i: number): number => stackWaterline(part, (-i / BEARINGS) * Math.PI * 2);
  // Each bearing takes the widest face halfway to its neighbours, so no lobe slips between.
  const outline = Array.from({ length: BEARINGS }, (_, i) => Math.max(face(i - 0.5), face(i), face(i + 0.5)) + 0.3);
  return { ...rockAt('stack', x, s, Math.max(...outline)), outline };
}

/** One leg of an arch, measured from the stone that is drawn. */
function legRock(part: LandformPart, side: 1 | -1, x: number, s: number): Rock {
  const reach = new Array<number>(BEARINGS).fill(0);
  for (const [dx, dz] of archFootline(part, side)) {
    // The leg stands `side * radius` along Z from the arch's centre; s runs along -Z.
    const ds = -(dz - side * part.radius);
    const bin = Math.round((Math.atan2(ds, dx) / (Math.PI * 2)) * BEARINGS + BEARINGS) % BEARINGS;
    reach[bin] = Math.max(reach[bin]!, Math.hypot(dx, ds));
  }
  const outline = reach.map((r, i) => Math.max(r, reach[(i + 1) % BEARINGS]!, reach[(i + BEARINGS - 1) % BEARINGS]!) + 0.3);
  return { ...rockAt('stack', x, s - side * part.radius, Math.max(...outline)), outline };
}

const cache = new Map<number, readonly Rock[]>();
const CACHE_LIMIT = 80;

const rockAt = (kind: Rock['kind'], x: number, s: number, radius: number): Rock =>
  ({ kind, x, s, radius, u: toRoadCoords(x, -s).u });

function offshore(index: number): Rock[] {
  return landformsInChunk(index).flatMap((form) => {
    const x = lateralX(form.s, form.u);
    return landformParts(form).flatMap((part): Rock[] => {
      const s = form.s - part.dz;
      if (part.shape === 'stack') return [stackRock(part, x + part.dx, s)];
      return ([-1, 1] as const).map((side) => legRock(part, side, x + part.dx, s));
    });
  });
}

/** Rocks standing in the shallows: low enough to be washed, tall enough to show. */
function shallows(index: number): Rock[] {
  return washRocks(index).flatMap((rock): Rock[] => {
    const [x, base, z] = [rock.matrix[12]!, rock.matrix[13]!, rock.matrix[14]!];
    const top = rock.centre[1] * 2 - base;
    if (base > 0.6 || top < 0.3) return [];
    const { s, u } = toRoadCoords(x, z);
    if (u < SHOULDER || terrainHeight(s, u) > 0.8) return [];
    const width = Math.hypot(rock.matrix[0]!, rock.matrix[1]!, rock.matrix[2]!);
    return [{ kind: 'shelf', x, s, u, radius: width * SHELF_SHARE }];
  });
}

export function rocksInChunk(index: number): readonly Rock[] {
  const known = cache.get(index);
  if (known) return known;
  const rocks = [...offshore(index), ...shallows(index)];
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(index, rocks);
  return rocks;
}

/** Rocks near enough to `s` to matter there. */
export function rocksAround(s: number): Rock[] {
  const here = Math.floor(s / CHUNK_LENGTH);
  return [here - 1, here, here + 1].flatMap((i) => rocksInChunk(i));
}
