/** Keeps plants and loose rocks out of buildings, yards and driveways. Runs in the chunk worker. */
import { lerp } from '../../core/math';
import { CHUNK_LENGTH, INSTANCE_STRIDE, type ChunkData, type ScatterKind } from '../chunkTypes';
import { sceneCoords } from '../lanes';
import { sitesBetween, type Site } from '../sites';
import { builtUp, townWeight } from '../towns';
import { drivewayFor, trackDistance } from './placement';
import { grazersIn } from './roadside/pasture';

/** Share of a site's radius each kind of thing must stay out of. */
const KEEP: Partial<Record<ScatterKind, number>> = {
  grass: 0.8, tallGrass: 0.92, poppy: 0.8, iceplant: 0.85,
  shrub: 1, sage: 0.95, cypress: 1.1, pine: 1.1,
  goldGrass: 0.85, iceBloom: 0.85, lupine: 0.85, goldfield: 0.8, daisy: 0.8, fern: 1, toyon: 1,
  redwood: 1.1, oak: 1.1, eucalyptus: 1.1, snag: 1.1, log: 1, stump: 1,
};

const CROWNED = new Set<ScatterKind>(['cypress', 'pine', 'redwood', 'oak', 'eucalyptus', 'snag']);

/**
 * True inside the wedge between the approach road and a lighthouse, where a tall
 * tree would cut the tower in half.
 */
function hidesLighthouse(site: Site, s: number, u: number, bulk: number): boolean {
  if (site.kind !== 'lighthouse') return false;
  const f = (u - 6) / (site.u - 6);
  if (f < 0 || f > 1) return false;
  return s > lerp(site.s - 120, site.s - 8, f) - bulk && s < lerp(site.s - 30, site.s + 8, f) + bulk;
}

export function isBuiltOn(sites: readonly Site[], kind: ScatterKind, s: number, u: number, width: number): boolean {
  const share = KEEP[kind];
  if (share === undefined) return false;
  const bulk = CROWNED.has(kind) ? width * 0.55 : width * 0.4;
  return sites.some((site) => {
    if (Math.hypot(s - site.s, u - site.u) < site.radius * share + bulk) return true;
    if (CROWNED.has(kind) && hidesLighthouse(site, s, u, bulk)) return true;
    const track = drivewayFor(site);
    return track !== null && trackDistance(track, s, u) < 2.6 + bulk;
  });
}

/** Wider than this is part of a cliff or cutting, not a loose boulder. */
const LOOSE_REACH = 4;

/** Tells whether a loose rock leaves this chunk's driveways and grazing stock clear. */
export function rockClearance(index: number): (s: number, u: number, reach: number) => boolean {
  const s0 = index * CHUNK_LENGTH;
  const tracks = sitesBetween(s0 - 60, s0 + CHUNK_LENGTH + 60).flatMap((site) => drivewayFor(site) ?? []);
  const grazers = grazersIn(index);
  return (s, u, reach) => !builtUp(s, u) && (reach > LOOSE_REACH || (
    tracks.every((track) => trackDistance(track, s, u) > 1.8 + reach)
    && grazers.every((g) => Math.hypot(g.s - s, g.u - u) > 1.4 + reach)
  ));
}

/** Trees and bushes would swallow the stock grazing beside the road. */
const BULKY = new Set<ScatterKind>([
  'shrub', 'toyon', 'cypress', 'pine', 'redwood', 'oak', 'eucalyptus', 'snag', 'log', 'stump',
]);

export function clearForLandmarks(index: number, scatter: ChunkData['scatter']): ChunkData['scatter'] {
  const s0 = index * CHUNK_LENGTH;
  const sites = sitesBetween(s0 - 60, s0 + CHUNK_LENGTH + 60);
  const grazers = grazersIn(index);
  const town = townWeight(s0) > 0 || townWeight(s0 + CHUNK_LENGTH) > 0;
  if (sites.length === 0 && grazers.length === 0 && !town) return scatter;
  return Object.fromEntries(Object.entries(scatter).map(([kind, list]) => {
    const kept: number[] = [];
    for (let i = 0; i < list.length; i += INSTANCE_STRIDE) {
      const z = list[i + 2]!;
      const s = s0 - z;
      const { u } = sceneCoords(list[i]!, -s);
      const width = list[i + 4]!;
      const overStock = BULKY.has(kind as ScatterKind)
        && grazers.some((g) => Math.hypot(g.s - s, g.u - u) < 1.6 + width * 0.45);
      // Poles stay: the wires strung between them come from their own schedule.
      const inTown = town && kind !== 'pole' && builtUp(s, u);
      if (!overStock && !inTown && !isBuiltOn(sites, kind as ScatterKind, s, u, width)) {
        kept.push(...list.subarray(i, i + INSTANCE_STRIDE));
      }
    }
    return [kind, kept.length === list.length ? list : new Float32Array(kept)];
  }));
}
