/** Where ground cover grows: grass, shrubs, ferns, ice plant and flower drifts. */
import { clamp01, lerp } from '../../core/math';
import { noise2 } from '../../core/noise';
import type { ScatterKind } from '../chunkTypes';
import type { Rule } from '../scatter';
import { SHOULDER, canyonFactor, coastShape, cutHeight } from '../terrain';
import { tunnelCover } from '../tunnels';
import { CANYON_FLOOR, canyonGround, creekDistance, gully, onCutFace } from './habitat';

interface Plant {
  /** Range of distances from the shoulder. */
  readonly reach: readonly [number, number];
  /** Above 1 crowds plants towards the road. */
  readonly bias: number;
  readonly height: readonly [number, number];
  /** Width over height. */
  readonly aspect: number;
  /** Chance of survival at a spot, 0..1, before the roll. */
  readonly habitat: (s: number, u: number) => number;
}

/** Soft-edged drifts: 1 inside a patch of noise, fraying to 0 outside it. */
const drift = (s: number, u: number, along: number, across: number, seed: number, from: number): number =>
  clamp01((noise2(s / along, u / across, seed) - from) * 5);

/** Cover that crowds the lip of the sea bluff, however wide the shelf is. */
function lip(kind: ScatterKind, near: number, plant: Omit<Plant, 'reach' | 'bias' | 'habitat'>, seed: number): Rule {
  return {
    kind,
    near,
    far: 0,
    place: (random, s) => {
      const d = coastShape(s).bluff - 0.5 - Math.pow(random(), 1.6) * 13;
      const u = SHOULDER + d;
      if (d < 1 || canyonFactor(s) > 0.15 || random() >= drift(s, u, 12, 6, seed, -0.18)) return null;
      const height = lerp(plant.height[0], plant.height[1], random());
      return { s, u, width: height * plant.aspect * lerp(0.85, 1.2, random()), height, sink: height * 0.08, tint: random() };
    },
  };
}

function ground(kind: ScatterKind, near: number, plant: Plant): Rule {
  return {
    kind,
    near,
    far: 0,
    place: (random, s) => {
      const [min, max] = plant.reach;
      const d = min + (max - min) * Math.pow(random(), plant.bias);
      const inland = random() < 0.5;
      if (!inland && d > coastShape(s).bluff - 0.4) return null;
      const u = (inland ? -1 : 1) * (SHOULDER + d);
      if (canyonFactor(s) > 0.15) return null;
      // Rock cuts stay bare: flat cards on a steep face look stuck on.
      if (inland && onCutFace(s, d)) return null;
      if (d < 5 && tunnelCover(s) > (inland ? 0.98 : 0)) return null;
      if (random() >= plant.habitat(s, u)) return null;
      // Plants swell towards the middle of their patch.
      const height = lerp(plant.height[0], plant.height[1], Math.pow(random(), 1.4));
      return { s, u, width: height * plant.aspect * lerp(0.85, 1.2, random()), height, sink: height * 0.08, tint: random() };
    },
  };
}

/** How far inland and seaward of the shoulder creek-side plants are sown. */
const CREEK_INLAND = 105;
const CREEK_SEAWARD = 55;

/** Streamside cover in the canyons the other rules leave bare. `damp` is 1 at the water's edge. */
function creek(
  kind: ScatterKind, near: number, plant: Pick<Plant, 'height' | 'aspect'>, habitat: (damp: number) => number,
  tint: readonly [number, number] = [0, 1],
): Rule {
  return {
    kind,
    near,
    far: 0,
    floor: CANYON_FLOOR,
    place: (random, s) => {
      if (canyonFactor(s) <= 0.15) return null;
      const u = lerp(-CREEK_INLAND, CREEK_SEAWARD, random());
      const damp = clamp01(1 - (creekDistance(s, u) - 4) / 14);
      if (random() >= habitat(damp) * drift(s, u, 8, 7, 241, -0.5)) return null;
      if (u < 0 && onCutFace(s, -u - SHOULDER)) return null;
      if (!canyonGround(s, u)) return null;
      const height = lerp(plant.height[0], plant.height[1], Math.pow(random(), 1.3));
      return {
        s, u, width: height * plant.aspect * lerp(0.85, 1.2, random()), height, sink: height * 0.1,
        tint: lerp(tint[0], tint[1], random()),
      };
    },
  };
}

/** 0 inland, rising towards the lip of a sea bluff. */
const bluffEdge = (s: number, u: number): number =>
  u > 0 ? clamp01(1 - (coastShape(s).bluff - (u - SHOULDER)) / 9) : 0;

const dryness = (s: number, u: number): number =>
  clamp01(0.55 + 0.9 * noise2(s / 74, u / 74, 64) + 0.35 * noise2(s / 19, u / 19, 65));

export const FLORA_RULES: readonly Rule[] = [
  ground('grass', 2100, {
    reach: [0.6, 34], bias: 1.7, height: [0.16, 0.46], aspect: 1.9,
    habitat: (s, u) => 0.3 + 0.7 * drift(s, u, 11, 8, 201, -0.2),
  }),
  ground('goldGrass', 1300, {
    reach: [1.3, 100], bias: 1.4, height: [0.34, 0.82], aspect: 1.15,
    habitat: (s, u) => drift(s, u, 19, 12, 202, -0.05) * clamp01(dryness(s, u) * 1.7 - 0.45),
  }),
  ground('tallGrass', 620, {
    reach: [1.7, 80], bias: 1.4, height: [0.5, 1.15], aspect: 0.8,
    habitat: (s, u) => drift(s, u, 14, 9, 203, 0.08) * clamp01(1.3 - dryness(s, u)),
  }),
  ground('shrub', 620, {
    reach: [3.1, 120], bias: 1.35, height: [0.65, 1.9], aspect: 1.45,
    habitat: (s, u) => Math.max(drift(s, u, 29, 18, 204, -0.02), bluffEdge(s, u) * 0.5),
  }),
  ground('sage', 330, {
    reach: [2.3, 55], bias: 1.3, height: [0.45, 1.05], aspect: 1.75,
    habitat: (s, u) => drift(s, u, 17, 11, 205, 0.05),
  }),
  ground('toyon', 170, {
    reach: [6.5, 110], bias: 1.2, height: [1.3, 2.9], aspect: 1.35,
    habitat: (s, u) => (u < 0 ? Math.max(drift(s, u, 38, 26, 206, 0.12), gully(s, u) * 0.8) : 0),
  }),
  ground('fern', 520, {
    reach: [1.5, 42], bias: 1.25, height: [0.4, 0.95], aspect: 1.8,
    // Shaded draws and the damp foot of rock cuts.
    habitat: (s, u) => (u < 0
      ? Math.max(gully(s, u) * drift(s, u, 9, 7, 207, -0.15), cutHeight(s) > 2 && -u - SHOULDER < 3.6 ? 0.55 : 0)
      : 0),
  }),
  ground('iceplant', 1100, {
    reach: [0.9, 90], bias: 1.35, height: [0.38, 0.75], aspect: 2.9,
    habitat: (s, u) => (u > 0 ? Math.max(bluffEdge(s, u) * drift(s, u, 13, 5, 208, -0.25), drift(s, u, 14, 6, 209, 0.14)) : 0),
  }),
  ground('iceBloom', 520, {
    reach: [0.9, 90], bias: 1.3, height: [0.36, 0.7], aspect: 2.7,
    habitat: (s, u) => (u > 0 ? Math.max(bluffEdge(s, u) * drift(s, u, 8, 4, 210, 0.02), drift(s, u, 14, 6, 209, 0.3)) : 0),
  }),
  lip('iceplant', 220, { height: [0.4, 0.8], aspect: 2.9 }, 231),
  lip('iceBloom', 90, { height: [0.36, 0.66], aspect: 2.7 }, 232),
  lip('goldGrass', 260, { height: [0.3, 0.65], aspect: 1.2 }, 233),
  lip('daisy', 180, { height: [0.17, 0.3], aspect: 2.3 }, 234),
  lip('sage', 80, { height: [0.4, 0.9], aspect: 1.75 }, 235),
  // Wildflower drifts: carpets where they occur and absent elsewhere.
  ground('poppy', 3200, {
    reach: [0.6, 32], bias: 1.45, height: [0.24, 0.46], aspect: 1.5,
    habitat: (s, u) => drift(s, u, 16, 7, 211, 0.2) * drift(s, u, 170, 60, 212, -0.2),
  }),
  ground('lupine', 1700, {
    reach: [1.3, 38], bias: 1.35, height: [0.42, 0.85], aspect: 1.05,
    habitat: (s, u) => drift(s, u, 13, 8, 213, 0.27) * drift(s, u, 150, 60, 214, -0.15),
  }),
  ground('goldfield', 2400, {
    reach: [0.6, 36], bias: 1.35, height: [0.15, 0.28], aspect: 2.5,
    habitat: (s, u) => drift(s, u, 19, 9, 215, 0.22) * drift(s, u, 190, 70, 216, -0.15),
  }),
  ground('daisy', 1400, {
    reach: [0.6, 28], bias: 1.4, height: [0.17, 0.3], aspect: 2.3,
    habitat: (s, u) => drift(s, u, 10, 6, 217, 0.3),
  }),
  // Willow thickets and ferns along the water, sage and scrub up the drier walls.
  creek('toyon', 1100, { height: [1.6, 3.8], aspect: 1.15 }, (damp) => damp, [0.15, 0.6]),
  creek('fern', 1400, { height: [0.5, 1.2], aspect: 1.7 }, (damp) => damp, [0.1, 0.5]),
  creek('tallGrass', 1200, { height: [0.55, 1.3], aspect: 0.9 }, (damp) => damp * 0.8, [0.2, 0.7]),
  creek('shrub', 1100, { height: [0.9, 2.4], aspect: 1.4 }, (damp) => 0.85 - damp * 0.45),
  creek('sage', 900, { height: [0.5, 1.2], aspect: 1.7 }, (damp) => 0.95 - damp * 0.75),
  creek('goldGrass', 1100, { height: [0.3, 0.65], aspect: 1.5 }, () => 0.7),
];
