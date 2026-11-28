/** Places plants, trees and roadside furniture for one chunk; rocks live in geology/. */
import { randomStream } from '../core/noise';
import { CHUNK_LENGTH, type Lod, type ScatterKind } from './chunkTypes';
import { POLE_U, polesBetween } from './landmarks/roadside/schedule';
import { sceneX } from './lanes';
import { roadHeading, roadY } from './road';
import { sunVisibility, type SunDirection } from './sunShadow';
import { createMeshGround } from './terrainMesh';
import { cachedSun } from './flora/light';
import { plantDeadwood, plantTrees } from './flora/forest';
import { FLORA_RULES } from './flora/rules';
import { SHOULDER, onBridge, terrainHeight } from './terrain';
import { tunnelCover } from './tunnels';

export interface Placement {
  readonly s: number;
  readonly u: number;
  readonly width: number;
  readonly height: number;
  readonly sink?: number;
  readonly yaw?: number;
  readonly tint?: number;
}

type Candidate = (random: () => number, s: number) => Placement | null;

export interface Rule {
  readonly kind: ScatterKind;
  readonly near: number;
  /** How many to keep in distant chunks. */
  readonly far: number;
  readonly place: Candidate;
  /** Lowest ground it takes; creek beds run closer to the tide than meadows. */
  readonly floor?: number;
}

/** Each plant rule draws from its own random stream, so places stay stable. */
const STREAMS: ReadonlyArray<readonly [Rule, number]> = FLORA_RULES.map((rule, i) => [rule, 100 + i] as const);

const PLANTS: ReadonlySet<ScatterKind> = new Set(FLORA_RULES.map((rule) => rule.kind));

function furniture(s0: number): Partial<Record<ScatterKind, Placement[]>> {
  const reflector: Placement[] = [];
  const pole: Placement[] = [];
  // Delineators stand just behind the inland rail, out of the car's reach.
  for (let s = s0; s < s0 + CHUNK_LENGTH; s += 12) {
    if (!onBridge(s) && tunnelCover(s) === 0) reflector.push({ s, u: -(SHOULDER + 2.45), width: 1, height: 1, yaw: -roadHeading(s) });
  }
  // The wires strung between poles come from the same schedule.
  for (const s of polesBetween(s0, s0 + CHUNK_LENGTH)) {
    pole.push({ s, u: POLE_U, width: 1, height: 1, yaw: -roadHeading(s), sink: 0.3 });
  }
  return { reflector, pole };
}

export function buildScatter(index: number, lod: Lod, sun: SunDirection): Partial<Record<ScatterKind, Float32Array>> {
  const s0 = index * CHUNK_LENGTH;
  const result: Partial<Record<ScatterKind, Float32Array>> = {};
  const meshGround = createMeshGround(s0, lod);
  const groundSun = cachedSun(sun);
  const encode = (kind: ScatterKind, placements: readonly Placement[], random: () => number): void => {
    if (placements.length === 0) return;
    const values = placements.flatMap((p) => {
      const x = sceneX(p.s, p.u);
      const ground = meshGround(p.s, p.u);
      const y = kind === 'reflector' ? roadY(p.s) - 0.12 : ground;
      // Small plants are numerous, so they share sun samples between neighbours.
      const lit = PLANTS.has(kind) && p.height < 3
        ? groundSun(x, y + 0.5, p.s, p.u) : sunVisibility(x, y + p.height * 0.6, -p.s, sun);
      const yaw = p.yaw ?? random() * Math.PI * 2;
      return [x, y - (p.sink ?? 0), -(p.s - s0), yaw, p.width, p.height, p.tint ?? random(), lit];
    });
    // Several rules may plant the same kind.
    const earlier = result[kind];
    const all = new Float32Array((earlier?.length ?? 0) + values.length);
    if (earlier) all.set(earlier);
    all.set(values, earlier?.length ?? 0);
    result[kind] = all;
  };

  for (const [rule, stream] of STREAMS) {
    const wanted = lod === 0 ? rule.near : rule.far;
    if (wanted === 0) continue;
    const random = randomStream(index * 131 + stream * 7919);
    const placements: Placement[] = [];
    // Sparser candidate positions in the distance keep the same overall spots.
    for (let i = 0; i < wanted; i++) {
      const s = s0 + random() * CHUNK_LENGTH;
      const placement = rule.place(random, s);
      // Nothing grows near the water line.
      const wet = placement && terrainHeight(placement.s, placement.u) < (rule.floor ?? 1.6);
      if (placement && !wet) placements.push(placement);
    }
    encode(rule.kind, placements, random);
  }

  // Trees stand in the same places at every level of detail, so none pop in.
  const dry = (p: Placement): boolean => terrainHeight(p.s, p.u) >= 1.6;
  const treeRandom = randomStream(index * 4099);
  for (const [kind, placements] of Object.entries(plantTrees(index))) {
    encode(kind as ScatterKind, placements.filter(dry), treeRandom);
  }
  if (lod === 0) {
    const woodRandom = randomStream(index * 2221);
    for (const [kind, placements] of Object.entries(plantDeadwood(index))) {
      encode(kind as ScatterKind, placements.filter(dry), woodRandom);
    }
    const random = randomStream(index * 977);
    for (const [kind, placements] of Object.entries(furniture(s0))) encode(kind as ScatterKind, placements, random);
  }
  return result;
}
