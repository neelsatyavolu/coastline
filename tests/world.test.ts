import { describe, expect, it } from 'vitest';
import { buildChunk, transferables } from '../src/world/buildChunk';
import { CHUNK_LENGTH, INSTANCE_STRIDE, type MeshData } from '../src/world/chunkTypes';
import { lateralX, roadCurvature, roadHeading, roadSurfaceOffset, roadX, roadY, toRoadCoords } from '../src/world/road';
import { sunVisibility } from '../src/world/sunShadow';
import { buildTerrain, shoreline } from '../src/world/terrainMesh';
import { SHOULDER, bridgeInCell, canyonFactor, onBridge, surfaceHeight, terrainHeight } from '../src/world/terrain';

const SUN = [0.62, 0.22, -0.75] as const;

const isSound = (mesh: MeshData): void => {
  expect(mesh.position.every(Number.isFinite)).toBe(true);
  expect(mesh.normal.every(Number.isFinite)).toBe(true);
  expect(Math.max(...mesh.index)).toBeLessThan(mesh.position.length / 3);
};

describe('road', () => {
  it('never swings or climbs too sharply over 200 km', () => {
    let tightest = 0;
    let steepest = 0;
    let swing = 0;
    for (let s = 0; s < 200_000; s += 4) {
      tightest = Math.max(tightest, Math.abs(roadCurvature(s)));
      steepest = Math.max(steepest, Math.abs(roadY(s + 4) - roadY(s)) / 4);
      swing = Math.max(swing, Math.abs(roadHeading(s)));
    }
    // Sharp bend sections go down to about 41 m; bends.test.ts checks the rest of the road.
    expect(1 / tightest).toBeGreaterThanOrEqual(38);
    expect(steepest).toBeLessThan(0.11);
    expect(swing).toBeLessThanOrEqual(1.05);
  });

  it('stays high above the sea and within a bounded corridor', () => {
    for (let s = 0; s < 100_000; s += 25) {
      expect(roadY(s)).toBeGreaterThan(10);
      expect(Math.abs(roadX(s))).toBeLessThan(200);
    }
  });

  it('round-trips road coordinates', () => {
    for (const [s, u] of [[0, 0], [815, 3.5], [12_345, -6]] as const) {
      const back = toRoadCoords(lateralX(s, u), -s);
      expect(back.s).toBeCloseTo(s, 6);
      expect(back.u).toBeCloseTo(u, 6);
    }
  });
});

describe('terrain', () => {
  it('sits just under the paved road', () => {
    for (let s = 0; s < 20_000; s += 37) {
      if (canyonFactor(s) > 0) continue;
      expect(terrainHeight(s, 0)).toBeLessThan(roadY(s) + roadSurfaceOffset(s, 0));
    }
  });

  it('drops to the sea on the right and rises into hills on the left', () => {
    for (let s = 50; s < 6000; s += 211) {
      expect(terrainHeight(s, SHOULDER + shoreline(s) + 30)).toBeLessThan(0);
      expect(terrainHeight(s, -900)).toBeGreaterThan(roadY(s));
    }
  });

  it('opens a canyon under each bridge while the car rides the deck', () => {
    const bridge = bridgeInCell(1);
    expect(onBridge(bridge.centre)).toBe(true);
    expect(terrainHeight(bridge.centre, 0)).toBeLessThan(roadY(bridge.centre) - 8);
    expect(surfaceHeight(bridge.centre, 5.9)).toBeGreaterThan(roadY(bridge.centre) - 1);
  });

  it('shades points behind high ground', () => {
    const open = sunVisibility(lateralX(0, 3), roadY(0) + 30, 0, SUN);
    const buried = sunVisibility(lateralX(0, -200), terrainHeight(0, -200) - 20, 0, SUN);
    expect(open).toBe(1);
    expect(buried).toBe(0);
  });
});

describe('chunks', () => {
  it('builds sound full-detail geometry, including across a bridge', () => {
    const index = Math.floor(bridgeInCell(0).centre / CHUNK_LENGTH);
    for (const i of [0, index, 57]) {
      const chunk = buildChunk(i, 0, SUN);
      isSound(chunk.terrain);
      isSound(chunk.road);
      for (const mesh of [chunk.foam, chunk.steel, chunk.timber, chunk.concrete]) if (mesh) isSound(mesh);
      for (const values of Object.values(chunk.scatter)) {
        expect(values.length % INSTANCE_STRIDE).toBe(0);
        expect(values.every(Number.isFinite)).toBe(true);
      }
      expect(transferables(chunk).length).toBeGreaterThan(8);
    }
    expect(buildChunk(index, 0, SUN).concrete).not.toBeNull();
  });

  it('lays no road-shaped gravel strip on the ground far below a bridge', () => {
    let checked = 0;
    for (let cell = 0; cell < 6; cell++) {
      const { centre } = bridgeInCell(cell);
      const s0 = Math.floor(centre / CHUNK_LENGTH) * CHUNK_LENGTH;
      const { position, data } = buildTerrain(s0, 0, SUN);
      for (let v = 0; v < position.length / 3; v++) {
        const s = s0 - position[v * 3 + 2]!;
        const y = position[v * 3 + 1]!;
        const { u } = toRoadCoords(position[v * 3]!, -s);
        // The canyon floor under the deck, clear of the creek bed and the beach.
        if (Math.abs(u) > SHOULDER || roadY(s) - y < 8 || y < 6 || Math.abs(s - centre) < 18) continue;
        expect(data![v * 4 + 1]!).toBeLessThan(0.2);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('never folds a creek-mouth beach into steps', () => {
    let checked = 0;
    for (let cell = 0; cell < 6; cell++) {
      const { centre } = bridgeInCell(cell);
      for (const offset of [-CHUNK_LENGTH, 0, CHUNK_LENGTH]) {
        const s0 = Math.floor((centre + offset) / CHUNK_LENGTH) * CHUNK_LENGTH;
        const { position, normal, data } = buildTerrain(s0, 0, SUN);
        for (let v = 0; v < position.length / 3; v++) {
          const s = s0 - position[v * 3 + 2]!;
          const y = position[v * 3 + 1]!;
          // Sand and pebbles of the canyon mouth, above the tide.
          if (canyonFactor(s) < 0.9 || data![v * 4 + 1]! < 1.9 || y < 1.5) continue;
          expect(normal[v * 3 + 1]!).toBeGreaterThan(0.2);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('builds much lighter distant chunks', () => {
    const near = buildChunk(4, 0, SUN);
    const far = buildChunk(4, 1, SUN);
    expect(far.terrain.index.length).toBeLessThan(near.terrain.index.length / 4);
    expect(far.scatter.grass).toBeUndefined();
  });

  it('is deterministic and joins seamlessly', () => {
    expect(buildChunk(9, 0, SUN).terrain.position).toEqual(buildChunk(9, 0, SUN).terrain.position);
    const a = buildTerrain(0, 0, SUN);
    const b = buildTerrain(CHUNK_LENGTH, 0, SUN);
    const columns = a.position.length / 3 / 51;
    for (let j = 0; j < columns; j++) {
      const end = (50 * columns + j) * 3;
      expect(a.position[end]).toBeCloseTo(b.position[j * 3]!, 3);
      expect(a.position[end + 1]).toBeCloseTo(b.position[j * 3 + 1]!, 3);
      expect(a.position[end + 2]! + CHUNK_LENGTH).toBeCloseTo(b.position[j * 3 + 2]!, 3);
    }
  });
});
