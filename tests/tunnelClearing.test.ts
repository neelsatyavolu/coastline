/** Nothing natural stands inside a tunnel. */
import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH, INSTANCE_STRIDE } from '../src/world/chunkTypes';
import { BLADE_STRIDE, TILE_LENGTH, buildGrassTile } from '../src/world/flora/grassTile';
import { rocksForChunk } from '../src/world/geology/placements';
import { layoutChunk } from '../src/world/landmarks/roadside/layout';
import type { SignAtlas } from '../src/world/landmarks/roadside/signAtlas';
import { sceneCoords } from '../src/world/lanes';
import { roadY, toRoadCoords } from '../src/world/road';
import { buildScatter } from '../src/world/scatter';
import { buildTerrain } from '../src/world/terrainMesh';
import { CROWN, WALL_LAND, WALL_SEA, floorAt } from '../src/world/tunnel/shape';
import { inTunnel, tunnelsBetween, type Tunnel } from '../src/world/tunnels';

const SUN = [0.6, 0.25, -0.75] as const;
const TUNNELS = tunnelsBetween(0, 60_000);
/** Built things that belong by a road; everything else that gets scattered grows or lies there. */
const FURNITURE = new Set(['reflector', 'pole']);

/** Whether a world point is in the air of the bore: between the walls, under the vault. */
function inBore(x: number, y: number, z: number): boolean {
  const { s, u } = toRoadCoords(x, z);
  return inTunnel(s) && u > WALL_LAND && u < WALL_SEA && y < roadY(s) + CROWN;
}

const chunksOf = (tunnel: Tunnel): number[] => {
  const first = Math.floor(tunnel.start / CHUNK_LENGTH);
  const last = Math.floor(tunnel.end / CHUNK_LENGTH);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
};

describe('inside a tunnel', () => {
  it('has tunnels to look at', () => {
    expect(TUNNELS.length).toBeGreaterThan(4);
  });

  it.each([0, 1] as const)('no rock reaches in (detail %i)', (lod) => {
    const found: string[] = [];
    for (const index of TUNNELS.flatMap(chunksOf)) {
      for (const rock of rocksForChunk(index, lod)) {
        const m = rock.matrix;
        // The corners of the rock's box: width and depth about the base, height above it.
        for (const a of [-0.5, 0, 0.5]) {
          for (const b of [0, 0.5, 1]) {
            for (const c of [-0.5, 0, 0.5]) {
              const at = [0, 1, 2].map((k) => m[12 + k]! + m[k]! * a + m[4 + k]! * b + m[8 + k]! * c);
              if (inBore(at[0]!, at[1]!, at[2]!)) found.push(`${rock.model} at s=${Math.round(-at[2]!)}`);
            }
          }
        }
      }
    }
    expect([...new Set(found)].slice(0, 5)).toEqual([]);
  });

  it.each([0, 1] as const)('no plant, log or stump stands there (detail %i)', (lod) => {
    const found: string[] = [];
    for (const index of TUNNELS.flatMap(chunksOf)) {
      for (const [kind, list] of Object.entries(buildScatter(index, lod, SUN))) {
        if (FURNITURE.has(kind)) continue;
        for (let i = 0; i < list.length; i += INSTANCE_STRIDE) {
          const reach = list[i + 4]! / 2;
          for (const side of [-reach, 0, reach]) {
            if (inBore(list[i]! + side, list[i + 1]!, list[i + 2]!)) found.push(`${kind} at s=${Math.round(-list[i + 2]!)}`);
          }
        }
      }
    }
    expect([...new Set(found)].slice(0, 5)).toEqual([]);
  });

  it('no stone is strewn on the verge and no animal stands there', () => {
    const atlas: SignAtlas = { texture: null as never, cell: () => ({ rect: [0, 0, 1, 1], width: 1, height: 1 }) };
    const natural = new Set(['pebble', 'cow', 'horse', 'sheep']);
    const found: string[] = [];
    for (const index of TUNNELS.flatMap(chunksOf)) {
      for (const item of layoutChunk(index, atlas, SUN).items) {
        if (!natural.has(item.pool)) continue;
        const e = item.matrix.elements;
        const z = e[14]! - index * CHUNK_LENGTH;
        if (inBore(e[12]!, e[13]!, z)) found.push(`${item.pool} at s=${Math.round(-z)}`);
      }
    }
    expect(found.slice(0, 5)).toEqual([]);
  });

  it('no grass grows', () => {
    let found = 0;
    for (const tunnel of TUNNELS) {
      for (let tile = Math.floor(tunnel.start / TILE_LENGTH); tile <= Math.floor(tunnel.end / TILE_LENGTH); tile++) {
        const { data } = buildGrassTile(tile, SUN);
        for (let i = 0; i < data.length; i += BLADE_STRIDE) {
          if (inBore(data[i]!, data[i + 1]!, data[i + 2]! - tile * TILE_LENGTH)) found++;
        }
      }
    }
    expect(found).toBe(0);
  });

  it('the ground beside the road is bare grit that meets the walls', () => {
    for (const tunnel of TUNNELS) {
      const s0 = Math.floor((tunnel.start + tunnel.end) / 2 / CHUNK_LENGTH) * CHUNK_LENGTH;
      const mesh = buildTerrain(s0, 0, SUN);
      const data = mesh.data!;
      let checked = 0;
      for (let v = 0; v < data.length / 4; v++) {
        const x = mesh.position[v * 3]!;
        const y = mesh.position[v * 3 + 1]!;
        const z = mesh.position[v * 3 + 2]! - s0;
        const { s, u } = sceneCoords(x, z);
        // Whole mesh rows inside the bore; the portals themselves are left alone.
        if (s < tunnel.start + 4 || s > tunnel.end - 4 || u < WALL_LAND || u > WALL_SEA) continue;
        const [stony, loose] = [data[v * 4]!, data[v * 4 + 1]!];
        expect(Math.max(stony, loose), `bare at s=${s.toFixed(0)} u=${u.toFixed(1)}`).toBeGreaterThan(0.95);
        // The walkway faces reach 0.4 m below the road, so ground above that leaves no gap.
        expect(y - floorAt(s, u), `level at s=${s.toFixed(0)} u=${u.toFixed(1)}`).toBeGreaterThan(-0.35);
        checked++;
      }
      expect(checked).toBeGreaterThan(20);
    }
  });
});
