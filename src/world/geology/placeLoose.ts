/** Fallen rock: talus and platforms at the shore, scree under cuts and meadow boulders. */
import { lerp } from '../../core/math';
import { noise2, randomStream } from '../../core/noise';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { sceneCoords, sceneX } from '../lanes';
import { roadY } from '../road';
import { createMeshGround, meshJut, shoreline } from '../terrainMesh';
import {
  BRIDGE_SPACING, SHOULDER, bridgeInCell, canyonFactor, coastShape, cutHeight, terrainHeight,
} from '../terrain';
import { siteInfluence } from '../sites';
import { BEACH_FOOT, FALLS_FOOT, FALLS_HEIGHT, FALLS_TOP, coveFactor, creekS } from './coast';
import { FALL_SPACING, cliffFallEnds, cliffFallInCell } from './creek';
import { landformParts, landformsInChunk } from './landforms';
import { rockInstance, tumbleAxes, yawAxes, type RockInstance } from './rockInstance';
import type { RockId } from './rockShapes';

interface Spec {
  readonly model: RockId;
  readonly s: number;
  readonly u: number;
  readonly width: number;
  readonly height: number;
  readonly depth?: number;
  /** Fraction of the height buried. */
  readonly sink: number;
  readonly yaw: number;
  readonly reach: number;
  readonly tint: number;
  readonly turf?: number;
  readonly extra?: boolean;
  /** Overrides the ground, for rocks standing in deep water. */
  readonly y?: number;
  /** Largest lean away from upright, in radians. */
  readonly tumble?: number;
}

type Ground = (s: number, u: number) => number;

/**
 * Distant chunks keep only rocks that show at least this far. Every class draws
 * from its own stream and the same draws at every level of detail, so a rock
 * never moves when its chunk changes detail.
 */
export const FAR_REACH = 600;

/** Rocks on the seaward shelf stay beyond this offset from the centre line. */
export const LIP_CLEARANCE = 7.9;

function stand(ground: Ground, spec: Spec): RockInstance {
  const y = spec.y ?? ground(spec.s, spec.u);
  return rockInstance({
    model: spec.model,
    // The cliff mesh is pushed sideways, so a rock on its face has to follow.
    base: [sceneX(spec.s, spec.u) + meshJut(spec.s, spec.u), y - spec.height * spec.sink, -spec.s],
    // The lean comes from the tint so that placement stays one random draw per fact.
    axes: spec.tumble
      ? tumbleAxes(spec.yaw, Math.sin(spec.tint * 91) * spec.tumble, Math.cos(spec.tint * 57) * spec.tumble)
      : yawAxes(spec.yaw),
    size: [spec.width, spec.height, spec.depth ?? spec.width],
    reach: spec.reach, tint: spec.tint,
    turf: spec.turf ?? 0, extra: spec.extra ?? false,
  });
}

/** Highest the ground may be for fallen rock to rest on it by the shore. */
const TALUS_TOP = 4.6;

/** Fallen rock lies at the foot: `u`, walked seawards until it is off the face. */
function footOfFace(s: number, u: number): number {
  let at = u;
  for (let n = 0; n < 24 && terrainHeight(s, at) > TALUS_TOP; n++) at += 1.2;
  return at;
}

/** Boulders at the foot of the sea cliff and platforms awash just off it. */
function shoreBoulders(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 30; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const big = random() < 0.12;
    const size = lerp(0.9, 2.9, Math.pow(random(), 1.7)) * (big ? 2.1 : 1);
    const offset = lerp(-6, 5, random());
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    // Coves keep a clear beach with only a few rocks.
    if (coveFactor(s) > 0.3 && random() < 0.88) continue;
    rocks.push(stand(ground, {
      model: i % 3 ? 'boulder' : 'stack', s, u: footOfFace(s, SHOULDER + shoreline(s) + offset),
      width: size * lerp(1, 1.9, spec.tint), depth: size * 1.15, height: size * 0.75,
      sink: 0.44, tumble: 0.45, reach: big ? 900 : 380, extra: !big, ...spec,
    }));
  }
  return rocks;
}

/** Wave-cut platforms awash just off the cliff. */
function shorePlatforms(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 5; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const width = lerp(5, 13, random());
    const offset = lerp(-2, 9, random());
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    if (coveFactor(s) > 0.4) continue;
    const u = SHOULDER + shoreline(s) + offset;
    const height = width * lerp(0.17, 0.3, random());
    rocks.push(stand(ground, {
      model: 'platform', s, u, width, depth: width * 1.15,
      // Only the broad ones can be made out from distant chunks.
      height, sink: 0.46, tumble: 0.2, reach: width > 9 ? 1100 : 560, y: 0.25, ...spec,
    }));
    // Upturned beds and fallen blocks break the platform's level top.
    for (let k = 0; k < 2; k++) {
      const side = k ? 1 : -1;
      const piece = width * lerp(0.24, 0.42, Math.abs(Math.sin(spec.tint * 37 + k * 2)));
      rocks.push(stand(ground, {
        model: k ? 'boulder' : 'stack', s: s + side * width * 0.27, u: u + Math.sin(spec.yaw + k * 3) * width * 0.2,
        width: piece, depth: piece * 0.75, height: piece * (k ? 0.65 : 0.95), sink: 0.3, tumble: 0.6,
        yaw: spec.yaw + k * 2.1, tint: (spec.tint + 0.31 * (k + 1)) % 1, reach: 480, extra: k === 1, y: 0.15,
      }));
    }
  }
  return rocks;
}


/** Cobbles strewn over a cove's beach and the talus piled where it meets the cliff. */
function beachRocks(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 90; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const talus = i % 3 === 0;
    const along = random();
    const size = talus ? lerp(0.6, 2.3, Math.pow(random(), 1.8)) : lerp(0.15, 0.6, Math.pow(random(), 2));
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    if (coveFactor(s) < 0.45 || canyonFactor(s) > 0.2) continue;
    const { bluff, cliff } = coastShape(s);
    const upper = bluff + cliff * BEACH_FOOT;
    const d = talus ? upper + lerp(-2, 2.5, along) : lerp(upper + 1, Math.max(upper + 2, shoreline(s) - 1), along);
    const u = footOfFace(s, SHOULDER + d);
    const ground_ = terrainHeight(s, u);
    if (ground_ < 0.15 || ground_ > TALUS_TOP) continue;
    rocks.push(stand(ground, {
      model: i % 4 ? 'boulder' : 'stack', s, u, width: size * 1.4, depth: size * 1.1, height: size * 0.75,
      sink: 0.4, tumble: 0.5, reach: talus ? 450 : 150, extra: !talus, ...spec,
    }));
  }
  return rocks;
}

/** Small stacks and skerries standing out in the water. */
function seaRocks(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 4; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const offset = lerp(9, 95, random());
    const size = lerp(2, 7, random()) * (random() < 0.12 ? 1.9 : 1);
    const tall = lerp(0.45, 1.25, random());
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    if (noise2(s / 140, 3.1, 73) < -0.05) continue;
    const u = SHOULDER + shoreline(s) + offset;
    rocks.push(stand(ground, {
      model: 'stack', s, u, width: size * 1.25, depth: size * 1.1,
      height: size * (tall + 0.25), sink: 0.3, tumble: 0.22, reach: 2600, y: -0.1, ...spec,
    }));
    rocks.push(...skerries(s, u, size, randomStream(Math.floor(spec.tint * 1e6) + i), ground));
  }
  return rocks;
}

/**
 * The broken rock around a stack: a leaning shoulder against it, then smaller
 * teeth and boulders trailing away, so no rock stands alone on the water.
 */
function skerries(s: number, u: number, size: number, random: () => number, ground: Ground): RockInstance[] {
  const start = random() * Math.PI * 2;
  return Array.from({ length: 5 }, (_, i): RockInstance => {
    const shoulder = i === 0;
    const bearing = start + i * 2.4 + random() * 0.8;
    const away = size * (shoulder ? 0.55 : lerp(0.85, 2.1, random()));
    const width = size * (shoulder ? 0.85 : lerp(0.28, 0.65, random()));
    const height = width * (shoulder ? lerp(0.9, 1.5, random()) : lerp(0.35, 1.15, random()));
    return stand(ground, {
      model: shoulder || i === 2 ? 'stack' : 'boulder',
      s: s + Math.sin(bearing) * away, u: Math.max(SHOULDER + 6, u + Math.cos(bearing) * away),
      width, depth: width * lerp(0.7, 1.2, random()), height, sink: 0.32, y: -0.1,
      yaw: random() * Math.PI * 2, tint: random(), tumble: 0.55,
      reach: shoulder ? 1600 : 560, extra: i > 2,
    });
  });
}

/** Fallen blocks heaped round the foot of each hero stack, so none rises clean from the water. */
function stackTalus(index: number, ground: Ground): RockInstance[] {
  return landformsInChunk(index).flatMap((form) => landformParts(form)
    .filter((part) => part.shape === 'stack')
    .flatMap((part) => {
      const random = randomStream(part.seed * 7919 + 3);
      const x = sceneX(form.s, form.u) + part.dx;
      const z = -(form.s - part.dz);
      return Array.from({ length: 6 }, (_, i): RockInstance => {
        const bearing = i * 1.15 + random() * 0.9;
        const away = part.radius * lerp(1.45, 2.3, random()) + 0.6;
        const width = part.radius * lerp(0.35, 0.85, Math.pow(random(), 1.4)) + 0.7;
        const { s, u } = sceneCoords(x + Math.cos(bearing) * away, z + Math.sin(bearing) * away);
        return stand(ground, {
          model: i % 3 ? 'boulder' : 'stack', s, u, width, depth: width * lerp(0.7, 1.15, random()),
          height: width * lerp(0.45, 1.05, random()), sink: 0.34, y: -0.1, tumble: 0.55,
          yaw: random() * Math.PI * 2, tint: random() * 0.6, reach: i < 3 ? 900 : 480, extra: i >= 3,
        });
      });
    }));
}

/** Rubble that has come down off a road cut, lying between ditch and rock. */
function scree(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 70; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    // The ditch and the very foot of the face, where the ground is where it seems.
    const d = lerp(2.3, 3.9, Math.pow(random(), 0.7));
    const size = lerp(0.16, 0.75, Math.pow(random(), 2.2));
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    if (cutHeight(s) < 1.6 || canyonFactor(s) > 0.05 || siteInfluence(s, -(SHOULDER + d)).weight > 0) continue;
    rocks.push(stand(ground, {
      model: 'boulder', s, u: -(SHOULDER + d), width: size * 1.2, height: size * 0.8, sink: 0.3,
      tumble: 0.6, reach: 140, extra: i % 2 === 0, ...spec,
    }));
  }
  return rocks;
}

/** Boulders in the grass. */
function meadowRocks(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 20; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const d = lerp(3.8, 48, Math.pow(random(), 1.2));
    const inland = random() < 0.6;
    const size = lerp(0.3, 1.5, Math.pow(random(), 1.8));
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    if (!inland && d > coastShape(s).bluff - 0.6) continue;
    if (canyonFactor(s) > 0.2 || (inland && cutHeight(s) > 2)) continue;
    const u = (inland ? -1 : 1) * (SHOULDER + d);
    if (siteInfluence(s, u, 1.2).weight > 0 || terrainHeight(s, u) < 1.6) continue;
    rocks.push(stand(ground, {
      model: 'boulder', s, u, width: size * 1.3, height: size * 0.85, sink: 0.35, reach: 330, turf: 0.5, ...spec,
    }));
  }
  return rocks;
}

/** Rocky outcrops breaking through the hillsides. */
function outcrops(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 5; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const u = -(SHOULDER + lerp(26, 260, Math.pow(random(), 1.2)));
    const size = lerp(3, 11, random());
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    // Outcrops gather where the rock noise says the soil is thin.
    if (noise2(s / 150, u / 90, 74) < 0.05 || canyonFactor(s) > 0.05) continue;
    if (siteInfluence(s, u, 1.6).weight > 0) continue;
    rocks.push(stand(ground, {
      model: i % 2 ? 'blocks' : 'platform', s, u, width: size * 1.8, depth: size, height: size * 0.55,
      sink: 0.52, reach: 1300, turf: 1, ...spec,
    }));
  }
  return rocks;
}

/** Rounded stones in and beside the creek under each bridge. */
function creekRocks(s0: number, centre: number, random: () => number): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 110; i++) {
    const u = lerp(-95, 40, random());
    const side = random() < 0.5 ? -1 : 1;
    // Most hug the water; some are strewn across the canyon floor.
    const s = creekS(centre, u) + side * lerp(1.6, i % 5 ? 8 : 24, Math.pow(random(), 1.5));
    const size = lerp(0.4, 2.8, Math.pow(random(), 2));
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    // Nothing can rest on the rock step of the fall; it would hang there.
    const onStep = u > FALLS_TOP - 1 && u < FALLS_FOOT + 1;
    if (s < s0 || s >= s0 + CHUNK_LENGTH || Math.abs(u) < 8 || onStep || terrainHeight(s, u) < 0.1) continue;
    rocks.push(stand(terrainHeight, {
      model: 'boulder', s, u, width: size * 1.3, height: size * 0.9, sink: 0.35, tumble: 0.5, reach: 600, ...spec,
    }));
  }
  return rocks;
}

/** Outcrops jutting from the walls of the canyon under each bridge. */
function wallRocks(s0: number, centre: number, random: () => number): RockInstance[] {
  const rocks: RockInstance[] = [];
  const { halfSpan } = bridgeInCell(Math.floor(centre / BRIDGE_SPACING));
  for (let i = 0; i < 90; i++) {
    const side = random() < 0.5 ? -1 : 1;
    const s = centre + side * halfSpan * lerp(0.3, 1.05, random());
    const u = lerp(-90, 42, random());
    const size = lerp(1.1, 4.2, Math.pow(random(), 1.7));
    const spec = { yaw: random() * Math.PI * 2, tint: random() * 0.7 };
    const canyon = canyonFactor(s);
    if (s < s0 || s >= s0 + CHUNK_LENGTH || Math.abs(u) < 9 || canyon < 0.08 || canyon > 0.92) continue;
    // Only on the walls: clear of the creek mouth below and the deck above.
    const y = terrainHeight(s, u);
    if (y < 4 || y + size * 1.4 > roadY(s) - 5 || siteInfluence(s, u, 1.25).weight > 0) continue;
    // A block can lodge on a bench or a slope; on a steeper face it would seem to hang.
    const reach = size * 0.7;
    const drop = Math.max(...[[reach, 0], [-reach, 0], [0, reach], [0, -reach]]
      .map(([ds, du]) => y - terrainHeight(s + ds!, u + du!)));
    if (drop > reach * 0.6) continue;
    rocks.push(stand(terrainHeight, {
      model: i % 3 ? 'boulder' : 'stack', s, u, width: size * 1.7, depth: size * 1.2, height: size,
      sink: 0.5, tumble: 0.35, reach: 700, turf: 0.5, ...spec,
    }));
  }
  return rocks;
}

/** Jointed rock either side of the creek's fall, framing the water. */
function fallsRocks(s0: number, centre: number, random: () => number): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 10; i++) {
    const side = i % 2 ? 1 : -1;
    const u = FALLS_FOOT - lerp(3, 5.5, random());
    const s = creekS(centre, u) + side * (4.4 + Math.floor(i / 2) * 3.3 + random() * 1.5);
    const height = FALLS_HEIGHT * lerp(0.4, 0.75, random()) * (1 - Math.floor(i / 2) * 0.1);
    const spec = { yaw: Math.PI / 2 + (random() - 0.5) * 0.7, tint: random() * 0.5 };
    if (s < s0 || s >= s0 + CHUNK_LENGTH) continue;
    rocks.push(stand(terrainHeight, {
      model: i % 3 ? 'blocks' : 'slab', s, u, width: height * lerp(1.1, 1.5, random()), height, depth: 4.5,
      sink: 0.18, reach: 800, turf: 0.5, y: terrainHeight(s, FALLS_FOOT + 1), ...spec,
    }));
  }
  return rocks;
}

/**
 * The shelf width that holds either side of `s`. Where the lip turns sharply the
 * mesh cuts the corner, and a rock set by the width at `s` alone would hang there.
 */
const solidBluff = (s: number): number =>
  Math.min(coastShape(s - 6).bluff, coastShape(s).bluff, coastShape(s + 6).bluff);

/** Weathered rock breaking through the turf along the lip of the sea cliff. */
function lipRocks(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 34; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const back = lerp(0.6, 3.2, random());
    const size = lerp(0.5, 2.6, Math.pow(random(), 1.8));
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    const u = SHOULDER + solidBluff(s) - back;
    // Never near the barrier, and only where rock noise says the soil is thin.
    if (u - size * 1.4 < LIP_CLEARANCE || canyonFactor(s) > 0.05 || noise2(s / 31, 7.7, 75) < -0.15) continue;
    if (siteInfluence(s, u, 1.25).weight > 0) continue;
    rocks.push(stand(ground, {
      model: i % 2 ? 'stack' : 'boulder', s, u,
      width: size * 1.7, depth: size * 1.35, height: size * 0.8, sink: 0.48, tumble: 0.25,
      reach: 420, turf: 0.45, extra: i % 3 === 0, ...spec,
    }));
  }
  return rocks;
}

/** Crags standing on the brink of broad headlands, which break their skyline. */
function crestRocks(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const rocks: RockInstance[] = [];
  for (let i = 0; i < 14; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const back = lerp(0.3, 3.5, random());
    const size = lerp(1.4, 4.2, Math.pow(random(), 1.5));
    const lift = lerp(0.55, 1.15, random());
    const spec = { yaw: random() * Math.PI * 2, tint: random() };
    const bluff = solidBluff(s);
    const u = SHOULDER + bluff - back;
    if (bluff < 15 || u - size * 1.4 < LIP_CLEARANCE || canyonFactor(s) > 0.05) continue;
    // They come in knots, with open turf between.
    if (noise2(s / 29, 2.3, 76) < -0.05 || siteInfluence(s, u, 1.25).weight > 0) continue;
    rocks.push(stand(ground, {
      model: i % 3 ? 'stack' : 'boulder', s, u, width: size * 1.35, depth: size * 1.15, height: size * lift,
      sink: 0.42, tumble: 0.3, reach: 900, turf: 0.35, ...spec,
    }));
  }
  return rocks;
}

/** Boulders that make a notch for a cliff fall at its head and take its water at the foot. */
function springRocks(s0: number, random: () => number, ground: Ground): RockInstance[] {
  const cell = Math.floor(s0 / FALL_SPACING);
  return [cell, cell + 1].flatMap((c) => {
    const at = cliffFallInCell(c);
    if (at === null || at < s0 - 8 || at >= s0 + CHUNK_LENGTH + 8) return [];
    const { head, foot } = cliffFallEnds(at);
    return Array.from({ length: 14 }, (_, i): RockInstance | null => {
      const atHead = i < 8;
      const side = i % 2 ? 1 : -1;
      const s = at + side * lerp(atHead ? 1.5 : 2.2, atHead ? 4 : 6, random());
      const u = atHead ? head + random() * 3.5 : foot + lerp(1, 4.5, random());
      const size = lerp(0.7, 1.9, random());
      const spec = { yaw: random() * Math.PI * 2, tint: random() * 0.35 };
      if (s < s0 || s >= s0 + CHUNK_LENGTH || u - size * 1.4 < LIP_CLEARANCE) return null;
      return stand(ground, {
        model: 'boulder', s, u, width: size * 1.5, depth: size * 1.2, height: size,
        sink: 0.4, tumble: 0.35, reach: 450, turf: atHead ? 0.5 : 0, ...spec,
      });
    }).filter((rock) => rock !== null);
  });
}

/**
 * The rocks that stand where the sea can reach them. They stand on the ideal
 * ground, which is far cheaper than the mesh and moves them only up or down.
 */
export function washLooseRocks(index: number, creek: number | null): RockInstance[] {
  const s0 = index * CHUNK_LENGTH;
  const ground = terrainHeight;
  return [
    ...shoreBoulders(s0, randomStream(index * 1297 + 5), ground),
    ...shorePlatforms(s0, randomStream(index * 353 + 7), ground),
    ...seaRocks(s0, randomStream(index * 191 + 19), ground),
    ...stackTalus(index, ground),
    ...(creek === null ? [] : creekRocks(s0, creek, randomStream(index * 59 + 1))),
  ];
}

export function looseRocks(index: number, lod: Lod, creek: number | null): RockInstance[] {
  const s0 = index * CHUNK_LENGTH;
  const ground = createMeshGround(s0, lod);
  const near = lod === 0;
  const rocks = [
    ...shoreBoulders(s0, randomStream(index * 1297 + 5), ground),
    ...shorePlatforms(s0, randomStream(index * 353 + 7), ground),
    ...seaRocks(s0, randomStream(index * 191 + 19), ground),
    ...stackTalus(index, ground),
    ...outcrops(s0, randomStream(index * 157 + 23), ground),
    ...crestRocks(s0, randomStream(index * 271 + 31), ground),
    // Small stuff that never shows on a distant chunk isn't worth making there.
    ...(near ? meadowRocks(s0, randomStream(index * 211 + 9), ground) : []),
    ...(near ? scree(s0, randomStream(index * 977 + 3), ground) : []),
    ...(near ? beachRocks(s0, randomStream(index * 617 + 13), ground) : []),
    ...(near ? lipRocks(s0, randomStream(index * 431 + 11), ground) : []),
    ...(near ? springRocks(s0, randomStream(index * 149 + 29), ground) : []),
    ...(creek === null ? [] : creekRocks(s0, creek, randomStream(index * 59 + 1))),
    ...(creek === null ? [] : fallsRocks(s0, creek, randomStream(index * 83 + 2))),
    ...(creek === null ? [] : wallRocks(s0, creek, randomStream(index * 101 + 41))),
  ];
  return near ? rocks : rocks.filter((rock) => rock.reach >= FAR_REACH);
}
