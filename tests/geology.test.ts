import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH } from '../src/world/chunkTypes';
import { BEACH_FOOT, beachHeight, cliffJut, coveFactor, strataLedges } from '../src/world/geology/coast';
import { chunkGeology, geologyBuffers } from '../src/world/geology/chunkGeology';
import { cliffFallData, cliffFallInCell, creekData } from '../src/world/geology/creek';
import { landformGeometry, landformInCell, landformsInChunk } from '../src/world/geology/landforms';
import { periodicNoise } from '../src/world/geology/macroNoise';
import { CUT_CLEARANCE } from '../src/world/geology/placeFaces';
import { creekNear, keepClear, rocksForChunk, washRocks } from '../src/world/geology/placements';
import { ridgeData, ridgeHeight } from '../src/world/geology/ridges';
import { rockInstance, tumbleAxes, yawAxes, type RockInstance } from '../src/world/geology/rockInstance';
import { barrierLand, barrierSea, sceneCoords } from '../src/world/lanes';
import { lateralX, roadY, toRoadCoords } from '../src/world/road';
import { createMeshGround, shoreline } from '../src/world/terrainMesh';
import { SHOULDER, bridgeInCell, coastShape, onBridge, terrainHeight } from '../src/world/terrain';

const CHUNKS = Array.from({ length: 60 }, (_, i) => i);

/** Points of a rock's box, pulled in because scans don't fill their corners. */
function outline(rock: RockInstance): Array<[number, number, number]> {
  const m = rock.matrix;
  const points: Array<[number, number, number]> = [];
  for (const x of [-0.36, 0, 0.36]) {
    for (const y of [0, 0.5, 0.9]) {
      for (const z of [-0.36, 0, 0.36]) {
        points.push([0, 1, 2].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!) as [number, number, number]);
      }
    }
  }
  return points;
}

/** Everything about a rock but its height, which follows whichever ground it stands on. */
const footprint = (r: RockInstance): string =>
  [r.model, ...r.matrix.filter((_, i) => i !== 13).map((v) => v.toFixed(4))].join();

describe('coast shapes', () => {
  it('keeps coves between none and full, with beaches that run down to the sea', () => {
    for (let s = 0; s < 20_000; s += 13) {
      expect(coveFactor(s)).toBeGreaterThanOrEqual(0);
      expect(coveFactor(s)).toBeLessThanOrEqual(1);
    }
    expect(beachHeight(100, 0)).toBeGreaterThan(2);
    expect(beachHeight(100, 40)).toBeLessThan(0);
    expect(BEACH_FOOT).toBeLessThan(1);
  });

  it('steps strata only where asked, and never by more than a band', () => {
    for (let y = -2; y < 30; y += 0.7) {
      expect(strataLedges(250, y, 0)).toBe(y);
      expect(Math.abs(strataLedges(250, y, 1) - y)).toBeLessThan(5.2);
    }
  });

  it('pins the cliff mesh at its lip', () => {
    expect(cliffJut(400, 0)).toBeCloseTo(0, 6);
  });

  it('has noise that tiles', () => {
    for (let y = 0; y < 1; y += 0.093) {
      expect(periodicNoise(0, y, 8, 5)).toBeCloseTo(periodicNoise(1, y, 8, 5), 6);
      expect(periodicNoise(y, 0, 16, 5)).toBeCloseTo(periodicNoise(y, 1, 16, 5), 6);
    }
  });

  it('finds the water beyond every cliff and beach', () => {
    for (let s = 0; s < 12_000; s += 47) {
      const d = shoreline(s);
      expect(d).toBeGreaterThan(coastShape(s).bluff);
      expect(terrainHeight(s, SHOULDER + d + 0.5)).toBeLessThan(0.6);
    }
  });
});

describe('rocks', () => {
  it('turns an instance into a matrix with matching centre and radius', () => {
    const rock = rockInstance({ model: 'boulder', base: [1, 2, 3], axes: yawAxes(0), size: [2, 4, 2], reach: 10, tint: 0 });
    expect(rock.centre).toEqual([1, 4, 3]);
    expect(rock.radius).toBeCloseTo(Math.hypot(2, 4, 2) / 2, 6);
    for (const axis of tumbleAxes(1, 0.4, -0.3)) expect(Math.hypot(...axis)).toBeCloseTo(1, 6);
  });

  it('is deterministic', () => {
    expect(rocksForChunk(9, 0)).toEqual(rocksForChunk(9, 0));
    expect(rocksForChunk(9, 1).length).toBeLessThan(rocksForChunk(9, 0).length);
  });

  it('never moves, resizes or invents a rock when a chunk drops in detail', () => {
    for (const index of CHUNKS) {
      const near = new Set(rocksForChunk(index, 0).map(footprint));
      const strays = rocksForChunk(index, 1).filter((r) => !near.has(footprint(r)));
      expect(strays.map((r) => `chunk ${index} ${r.model} reach ${r.reach}`)).toEqual([]);
    }
  });

  it('keeps every rock that shows from very far on distant chunks', () => {
    for (const index of CHUNKS) {
      const landmarks = (lod: 0 | 1): number => rocksForChunk(index, lod).filter((r) => r.reach >= 2000 && !r.face).length;
      expect(landmarks(1)).toBe(landmarks(0));
    }
  });

  it('gives the sea every sizeable rock standing in the water, and nothing undrawn', () => {
    for (const index of CHUNKS) {
      const drawn = rocksForChunk(index, 0);
      const wash = washRocks(index);
      for (const rock of wash) expect(drawn.map(footprint)).toContain(footprint(rock));
      const wading = drawn.filter((rock) => {
        const base = rock.matrix[13]!;
        const { s, u } = toRoadCoords(rock.matrix[12]!, rock.matrix[14]!);
        return rock.radius > 2 && base <= 0.6 && rock.centre[1] * 2 - base >= 0.3
          && u >= SHOULDER && terrainHeight(s, u) <= 0.8;
      });
      for (const rock of wading) expect(wash.map(footprint)).toContain(footprint(rock));
    }
  });

  it('slides an inland rock back from the barrier', () => {
    const close = rockInstance({
      model: 'slab', base: [lateralX(600, -9), roadY(600), -600], axes: yawAxes(Math.PI / 2),
      size: [6, 5, 4], reach: 10, tint: 0,
    });
    const moved = keepClear(close);
    expect(toRoadCoords(moved.matrix[12]!, moved.matrix[14]!).u).toBeLessThan(-CUT_CLEARANCE);
  });

  it('never reaches into the driving corridor', () => {
    const intruders: string[] = [];
    for (const index of CHUNKS) {
      for (const rock of rocksForChunk(index, 0)) {
        for (const [x, y, z] of outline(rock)) {
          const { s, u } = toRoadCoords(x, z);
          if (onBridge(s) || y < roadY(s) - 0.6 || y > roadY(s) + 5) continue;
          if (u > barrierLand(s) && u < barrierSea(s)) intruders.push(`${rock.model} at s=${s.toFixed(0)} u=${u.toFixed(1)}`);
        }
      }
    }
    expect(intruders).toEqual([]);
  });

  it('buries the foot of every boulder', () => {
    for (const index of CHUNKS.slice(0, 20)) {
      const ground = createMeshGround(index * CHUNK_LENGTH, 0);
      for (const rock of rocksForChunk(index, 0)) {
        if (rock.model !== 'boulder' || creekNear(index) !== null) continue;
        const x = rock.matrix[12]!;
        // The ground is read at narrow-road offsets, wherever the road is wide.
        const { s, u } = sceneCoords(x, rock.matrix[14]!);
        // Rocks on the ragged cliff face are pushed sideways with it, so their
        // offset can't be read back from where they stand.
        const { bluff, cliff } = coastShape(s);
        if (u > SHOULDER + bluff - 5 && u < SHOULDER + bluff + cliff + 5) continue;
        expect(rock.matrix[13]!).toBeLessThan(Math.max(ground(s, u), 0) + 0.2);
      }
    }
  });
});

describe('sea stacks and arches', () => {
  const forms = Array.from({ length: 40 }, (_, c) => landformInCell(c)).filter((f) => f !== null);

  it('stand in the water, one chunk each', () => {
    expect(forms.length).toBeGreaterThan(15);
    for (const form of forms) {
      expect(terrainHeight(form.s, form.u)).toBeLessThan(0);
      expect(landformsInChunk(Math.floor(form.s / CHUNK_LENGTH))).toContainEqual(form);
    }
  });

  it('build sound geometry rooted below the sea', () => {
    for (const form of forms.slice(0, 8)) {
      const geometry = landformGeometry(form, Math.floor(form.s / CHUNK_LENGTH) * CHUNK_LENGTH);
      const position = geometry.getAttribute('position');
      expect(Array.from(position.array).every(Number.isFinite)).toBe(true);
      expect(geometry.boundingBox ?? (geometry.computeBoundingBox(), geometry.boundingBox)).toBeTruthy();
      expect(geometry.boundingBox!.min.y).toBeLessThan(-1);
      expect(geometry.boundingBox!.max.y).toBeGreaterThan(7);
    }
  });
});

describe('creeks and distant land', () => {
  it('lays water on the ground with at least one fall', () => {
    const { centre } = bridgeInCell(1);
    const s0 = Math.floor(centre / CHUNK_LENGTH) * CHUNK_LENGTH;
    const water = creekData(centre, s0);
    expect(water.position.every(Number.isFinite)).toBe(true);
    expect(Math.max(...water.index)).toBeLessThan(water.position.length / 3);
    expect(water.splashes.length).toBeGreaterThan(0);
    for (let i = 1; i < water.position.length; i += 3) expect(water.position[i]!).toBeGreaterThan(0);
  });

  it('fades the creek into the beach instead of plunging off its edge', () => {
    for (const cell of [0, 1, 2, 3]) {
      const { centre } = bridgeInCell(cell);
      const s0 = Math.floor(centre / CHUNK_LENGTH) * CHUNK_LENGTH;
      const { position, flow, splashes } = creekData(centre, s0);
      const last = flow.length - 3;
      expect(flow[last + 2]).toBeCloseTo(-1, 5);
      for (let i = 0; i < position.length; i += 3) {
        const { u } = toRoadCoords(position[i]!, position[i + 2]! - s0);
        if (u > 8) expect(flow[i + 2]!).toBeLessThanOrEqual(0.05);
      }
      for (const [x, , z] of splashes) expect(toRoadCoords(x, z - s0).u).toBeLessThan(0);
    }
  });

  it('widens a cliff fall on the way down, with spray at its foot', () => {
    const at = cliffFallInCell(0)!;
    const water = cliffFallData(at, Math.floor(at / CHUNK_LENGTH) * CHUNK_LENGTH);
    const columns = 9;
    const width = (row: number): number => {
      const a = row * columns * 3;
      const b = a + (columns - 1) * 3;
      return Math.abs(water.position[a + 2]! - water.position[b + 2]!);
    };
    const rows = water.position.length / 3 / columns;
    expect(width(rows - 1)).toBeGreaterThan(width(0) * 3);
    expect(water.splashes.length).toBeGreaterThan(0);
  });

  it('pours a fall into some coves, clear of the barrier', () => {
    const falls = [0, 1, 2, 3, 4, 5].map((c) => cliffFallInCell(c)).filter((s) => s !== null);
    expect(falls.length).toBeGreaterThan(1);
    for (const at of falls) {
      const water = cliffFallData(at, Math.floor(at / CHUNK_LENGTH) * CHUNK_LENGTH);
      expect(coveFactor(at)).toBeGreaterThan(0.8);
      expect(water.position.every(Number.isFinite)).toBe(true);
      expect(water.splashes.length).toBeGreaterThan(0);
      expect(toRoadCoords(water.position[0]!, -at).u).toBeGreaterThan(barrierSea(at));
    }
  });

  it('hands each stream to exactly one chunk, with transferable buffers', () => {
    const at = cliffFallInCell(0)!;
    const home = Math.floor(at / CHUNK_LENGTH);
    const chunk = chunkGeology(home, 0, [0.62, 0.22, -0.75]);
    expect(chunk.water.length).toBeGreaterThan(0);
    expect(chunkGeology(home, 1, [0.62, 0.22, -0.75]).water).toEqual([]);
    expect(new Set(geologyBuffers(chunk)).size).toBe(geologyBuffers(chunk).length);
  });

  it('raises ranges inland and hides their near edge', () => {
    expect(ridgeHeight(500, -4100)).toBeGreaterThan(ridgeHeight(500, -1330));
    const data = ridgeData(960);
    expect(data.position.every(Number.isFinite)).toBe(true);
    expect(data.position.length).toBe(data.colour.length);
    expect(data.position[1]!).toBeLessThan(terrainHeight(960 - 2400, -1330));
  });
});

describe('coarse coast', () => {
  it('stays under the streamed ground, including across canyons', () => {
    const base = 1920;
    const data = ridgeData(base);
    let checked = 0;
    for (let i = 0; i < data.position.length; i += 3) {
      const [x, y, z] = [data.position[i]!, data.position[i + 1]!, data.position[i + 2]!];
      const { s, u } = sceneCoords(x, z - base);
      if (u < -1200 || u > -10 || s < base + 2040) continue;
      expect(y).toBeLessThan(terrainHeight(s, u) - 3);
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });
});
