import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSTANCE_STRIDE, CHUNK_LENGTH } from '../src/world/chunkTypes';
import { FOLIAGE_CELLS } from '../src/world/flora/atlas';
import { plantDeadwood, plantTrees } from '../src/world/flora/forest';
import { GRASS_FAR, grassKeep } from '../src/world/flora/grassDensity';
import { BLADE_STRIDE, TILE_CANDIDATES, TILE_LENGTH, buildGrassTile } from '../src/world/flora/grassTile';
import { DECK_CLEAR, creekDistance, onCutFace } from '../src/world/flora/habitat';
import { FLORA_RULES } from '../src/world/flora/rules';
import { TREE_KINDS, treeGeometry } from '../src/world/flora/trees';
import { roadY, toRoadCoords } from '../src/world/road';
import { buildScatter } from '../src/world/scatter';
import { siteInfluence } from '../src/world/sites';
import { SHOULDER, bridgeInCell, canyonFactor, terrainHeight } from '../src/world/terrain';
import { randomStream } from '../src/core/noise';

const SUN = [0.6, 0.25, -0.75] as const;
const CHUNKS = [0, 3, 8, 14, 21, 33];

describe('foliage atlas', () => {
  it('numbers its cells in the order the packer writes them', () => {
    const source = readFileSync(new URL('../scripts/assets/pack-foliage.mjs', import.meta.url), 'utf8');
    const order = source.slice(source.indexOf('const ORDER'), source.indexOf('];', source.indexOf('const ORDER')));
    const names = [...order.matchAll(/name: '(\w+)'/g)].map((m) => m[1]);
    expect(names).toEqual(Object.keys(FOLIAGE_CELLS));
    expect(Object.values(FOLIAGE_CELLS)).toEqual(names.map((_, i) => i));
  });
});

describe('trees', () => {
  it('plants the same trees every time', () => {
    expect(plantTrees(7)).toEqual(plantTrees(7));
  });

  it('keeps them off the road, out of landmarks and clear of bridges', () => {
    for (const index of CHUNKS) {
      for (const tree of Object.values(plantTrees(index)).flat()) {
        expect(Math.abs(tree.u)).toBeGreaterThan(SHOULDER + 4);
        expect(siteInfluence(tree.s, tree.u, 1.6).weight).toBe(0);
        if (canyonFactor(tree.s) > 0.05) expect(tree.u).toBeLessThan(-30);
      }
    }
  });

  it('grows forests of several species over a long stretch', () => {
    const counts = Object.fromEntries(TREE_KINDS.map((k) => [k, 0]));
    for (let index = 0; index < 60; index++) {
      for (const [kind, list] of Object.entries(plantTrees(index))) counts[kind]! += list.length;
    }
    for (const kind of TREE_KINDS) expect(counts[kind]).toBeGreaterThan(10);
    expect(Object.values(counts).reduce((a, b) => a + b, 0) / 60).toBeGreaterThan(150);
  });

  it('stands in the same places at both levels of detail', () => {
    const near = buildScatter(5, 0, SUN);
    const far = buildScatter(5, 1, SUN);
    for (const kind of TREE_KINDS) {
      const a = near[kind] ?? new Float32Array();
      const b = far[kind] ?? new Float32Array();
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i += INSTANCE_STRIDE) {
        expect(b[i]).toBe(a[i]);
        expect(b[i + 2]).toBe(a[i + 2]);
        expect(b[i + 5]).toBe(a[i + 5]);
      }
    }
  });

  it('builds every species as finite geometry cheap enough to instance', () => {
    for (const kind of TREE_KINDS) {
      const geometry = treeGeometry(kind, 5);
      const position = geometry.getAttribute('position');
      expect(Array.from(position.array).every(Number.isFinite)).toBe(true);
      expect(geometry.index!.count / 3).toBeLessThan(800);
      for (const name of ['normal', 'leafUv', 'cellOffset', 'shade']) {
        expect(geometry.getAttribute(name).count).toBe(position.count);
      }
    }
  });

  it('lays fallen wood only beside the road', () => {
    for (const index of CHUNKS) {
      const { log, stump } = plantDeadwood(index);
      for (const piece of [...log, ...stump]) expect(Math.abs(piece.u)).toBeGreaterThan(SHOULDER + 3);
    }
  });
});

describe('ground cover', () => {
  it('never grows on the road or a rock face', () => {
    for (const rule of FLORA_RULES) {
      const random = randomStream(99);
      for (let i = 0; i < 1500; i++) {
        const s = random() * 6000;
        const plant = rule.place(random, s);
        if (!plant) continue;
        // Canyon plants may grow far below the deck.
        if (Math.abs(plant.u) <= SHOULDER) {
          expect(roadY(plant.s) - terrainHeight(plant.s, plant.u)).toBeGreaterThanOrEqual(DECK_CLEAR);
        }
        if (plant.u < 0) expect(onCutFace(s, -plant.u - SHOULDER)).toBe(false);
      }
    }
  });
});

describe('creek canyons', () => {
  const { centre } = bridgeInCell(0);
  const index = Math.floor(centre / CHUNK_LENGTH);
  const scatter = buildScatter(index, 0, SUN);

  it('are dressed with plants that stay out of the water', () => {
    let planted = 0;
    for (const kind of ['toyon', 'fern', 'tallGrass', 'shrub', 'sage'] as const) {
      const list = scatter[kind] ?? new Float32Array();
      for (let i = 0; i < list.length; i += INSTANCE_STRIDE) {
        const s = index * CHUNK_LENGTH - list[i + 2]!;
        const { u } = toRoadCoords(list[i]!, -s);
        if (canyonFactor(s) < 0.5) continue;
        planted++;
        expect(creekDistance(s, u)).toBeGreaterThan(2);
      }
    }
    expect(planted).toBeGreaterThan(150);
  });
});

describe('chunk scatter', () => {
  it('keeps the plants of every rule that shares a kind', () => {
    let inland = 0;
    let seaward = 0;
    for (const index of CHUNKS) {
      const list = buildScatter(index, 0, SUN).goldGrass ?? new Float32Array();
      for (let i = 0; i < list.length; i += INSTANCE_STRIDE) {
        const s = index * CHUNK_LENGTH - list[i + 2]!;
        if (toRoadCoords(list[i]!, -s).u < 0) inland++;
        else seaward++;
      }
    }
    // Meadow rules reach inland; the bluff-lip rule only plants the sea side.
    expect(inland).toBeGreaterThan(50);
    expect(seaward).toBeGreaterThan(50);
  });
});

describe('grass field', () => {
  const tile = buildGrassTile(80, SUN);

  it('is deterministic and fits its buffer', () => {
    expect(buildGrassTile(80, SUN).data).toEqual(tile.data);
    expect(tile.data.length / BLADE_STRIDE).toBeGreaterThan(500);
    expect(tile.data.length / BLADE_STRIDE).toBeLessThanOrEqual(TILE_CANDIDATES);
  });

  it('keeps blades inside its stretch, off the pavement and in rank order', () => {
    let rank = -1;
    for (let i = 0; i < tile.data.length; i += BLADE_STRIDE) {
      const [x, y, z] = [tile.data[i]!, tile.data[i + 1]!, tile.data[i + 2]!];
      const s = 80 * TILE_LENGTH - z;
      expect(-z).toBeGreaterThanOrEqual(0);
      expect(-z).toBeLessThanOrEqual(TILE_LENGTH);
      expect(Math.abs(toRoadCoords(x, -s).u)).toBeGreaterThan(SHOULDER);
      expect(tile.data[i + 5]!).toBeGreaterThan(rank);
      rank = tile.data[i + 5]!;
      expect(x).toBeGreaterThanOrEqual(tile.bounds[0]!);
      expect(y).toBeLessThanOrEqual(tile.bounds[4]!);
    }
  });

  it('thins steadily with distance and ends', () => {
    let last = 1;
    for (let d = 0; d <= GRASS_FAR + 5; d++) {
      const keep = grassKeep(d);
      expect(keep).toBeLessThanOrEqual(last);
      last = keep;
    }
    expect(grassKeep(0)).toBe(1);
    expect(grassKeep(GRASS_FAR)).toBe(0);
    expect(grassKeep(40, 0.5)).toBe(0);
    expect(CHUNK_LENGTH % TILE_LENGTH).toBe(0);
  });
});
