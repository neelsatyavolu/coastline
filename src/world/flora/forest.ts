/** Plants the trees of one chunk: groves, forests, windrows and lone cypresses. */
import { clamp01, lerp, smoothstep } from '../../core/math';
import { noise1, noise2, randomStream } from '../../core/noise';
import { CHUNK_LENGTH } from '../chunkTypes';
import type { Placement } from '../scatter';
import { siteInfluence } from '../sites';
import { SHOULDER, canyonFactor, coastShape, cutHeight, terrainHeight } from '../terrain';
import { canyonGround, creekDistance, gully } from './habitat';
import { TREE_KINDS, type TreeKind } from './trees';

/** Trees further inland than this are only ever drawn as impostors. */
export const NEAR_TREE_OFFSET = 95;

const HEIGHTS: Record<TreeKind, readonly [number, number]> = {
  cypress: [5.5, 11.5], pine: [7.5, 16], redwood: [16, 30], oak: [4.6, 8.6], eucalyptus: [13, 23], snag: [5, 11],
};

const INLAND_CANDIDATES = 1700;
const COAST_CANDIDATES = 110;
const INLAND_REACH = 560;
const WINDROW_STEP = 6.5;

export type Trees = Record<TreeKind, Placement[]>;

/** How thickly forest covers a spot, 0..1: broad stands that gather in gullies. */
export function forestCover(s: number, u: number): number {
  const stand = noise2(s / 155, u / 120, 71) + 0.35 * noise2(s / 41, u / 37, 72);
  return clamp01((stand + gully(s, u) * 0.85 - 0.28) * 2.4);
}

function inlandSpecies(s: number, u: number, roll: number): TreeKind {
  const damp = gully(s, u) + 0.6 * noise2(s / 330, u / 260, 83);
  if (roll < 0.016) return 'snag';
  if (damp > 0.55) return roll < 0.66 ? 'redwood' : roll < 0.9 ? 'pine' : 'oak';
  const dry = noise1(s / 520, 81) + 0.5 * noise2(s / 120, u / 90, 82);
  if (dry > 0.22) return roll < 0.8 ? 'oak' : 'pine';
  if (dry < -0.42) return roll < 0.55 ? 'cypress' : 'pine';
  return roll < 0.86 ? 'pine' : 'oak';
}

const clearOfSites = (s: number, u: number): boolean => siteInfluence(s, u, 1.6).weight <= 0;

export function plantTrees(index: number): Trees {
  const s0 = index * CHUNK_LENGTH;
  const random = randomStream(index * 6151 + 17);
  const trees = Object.fromEntries(TREE_KINDS.map((k) => [k, [] as Placement[]])) as Trees;
  const add = (kind: TreeKind, s: number, u: number, scale = 1): void => {
    if (!clearOfSites(s, u)) return;
    const height = lerp(HEIGHTS[kind][0], HEIGHTS[kind][1], random()) * scale;
    // Cypresses are all combed the same way by the sea wind.
    const yaw = kind === 'cypress' ? (random() - 0.5) * 0.7 : undefined;
    trees[kind].push({
      s, u, width: height * lerp(0.84, 1.18, random()), height, sink: 0.25 + height * 0.025, tint: random(),
      ...(yaw === undefined ? {} : { yaw }),
    });
  };

  // Forests and savanna over the hills.
  for (let i = 0; i < INLAND_CANDIDATES; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const d = 7 + Math.pow(random(), 1.12) * INLAND_REACH;
    const u = -(SHOULDER + d);
    const roll = random();
    const canyon = canyonFactor(s);
    if (canyon > 0.05) {
      if (d > 40 && roll < 0.3) add('redwood', s, u, 0.85);
      // Low, willowy trees crowd the water just inland of the bridge.
      else if (d > 26 && roll > 0.62 && creekDistance(s, u) < 16 && canyonGround(s, u)) add('oak', s, u, 0.6);
      continue;
    }
    const cut = cutHeight(s);
    if (cut > 3 && d < 7 + cut * 0.9) continue;
    // The verge stays open so the view up the hills is never walled off.
    const open = smoothstep(6, 34, d);
    const cover = forestCover(s, u);
    if (random() < cover * lerp(0.22, 1, open)) {
      add(inlandSpecies(s, u, roll), s, u);
    } else if (roll < 0.012) {
      add(roll < 0.002 ? 'snag' : 'oak', s, u);
    } else if (d > NEAR_TREE_OFFSET && roll < 0.5 && noise2(s / 31, u / 23, 84) > 0.24) {
      // Chaparral: knee-high live oak scrub speckling the open slopes.
      add('oak', s, u, 0.28);
    }
  }

  // Cypresses and the odd pine out on the headlands.
  for (let i = 0; i < COAST_CANDIDATES; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const bluff = coastShape(s).bluff;
    const roll = random();
    const d = lerp(10, Math.max(10, bluff - 4), random());
    if (bluff < 19 || canyonFactor(s) > 0.05) continue;
    if (noise2(s / 64, d / 30, 72) < 0.14) continue;
    add(roll < 0.04 ? 'snag' : roll < 0.82 ? 'cypress' : 'pine', s, SHOULDER + d, 0.85);
  }

  // Blue gum windrows line some straights, ragged with age: gaps, stragglers and saplings.
  for (let s = Math.ceil(s0 / WINDROW_STEP) * WINDROW_STEP; s < s0 + CHUNK_LENGTH; s += WINDROW_STEP) {
    if (noise1(s / 330, 85) < 0.42 || canyonFactor(s) > 0.02 || cutHeight(s) > 1.5) continue;
    if (noise1(s / 27, 86) < -0.42) continue;
    for (const [d, chance] of [[9.5, 0.86], [15, 0.55]] as const) {
      if (random() >= chance) continue;
      const age = random() < 0.2 ? lerp(0.38, 0.62, random()) : lerp(0.76, 1.12, random());
      add('eucalyptus', s + (random() - 0.5) * 5, -(SHOULDER + d + (random() - 0.5) * 3.4), age);
    }
  }
  return trees;
}

function level(s: number, u: number): boolean {
  const middle = terrainHeight(s, u);
  return [[2, 0], [-2, 0], [0, 2], [0, -2]].every(([along, across]) =>
    Math.abs(terrainHeight(s + along!, u + across!) - middle) < 0.45);
}

/** Fallen trunks and stumps near the forest edge. */
export function plantDeadwood(index: number): { log: Placement[]; stump: Placement[] } {
  const s0 = index * CHUNK_LENGTH;
  const random = randomStream(index * 3571 + 5);
  const log: Placement[] = [];
  const stump: Placement[] = [];
  for (let i = 0; i < 70; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const inland = random() < 0.8;
    const d = 3.6 + random() * 38;
    const u = (inland ? -1 : 1) * (SHOULDER + d);
    if ((!inland && d > coastShape(s).bluff - 3) || canyonFactor(s) > 0.05 || !clearOfSites(s, u)) continue;
    // Trunks lie flat, so they need level ground along their whole length.
    if (!level(s, u)) continue;
    if (random() > 0.12 + forestCover(s, u) * 0.6) continue;
    const scale = lerp(0.55, 1.15, random());
    if (random() < 0.65) log.push({ s, u, width: scale, height: scale, sink: 0.14 * scale, tint: random() });
    else stump.push({ s, u, width: scale * 0.8, height: scale, sink: 0.1, tint: random() });
  }
  return { log, stump };
}
