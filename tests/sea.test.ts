import { describe, expect, it } from 'vitest';
import { sceneX } from '../src/world/lanes';
import { roadX } from '../src/world/road';
import { coveFactor } from '../src/world/geology/coast';
import { landformGeometry, landformParts, landformsInChunk } from '../src/world/geology/landforms';
import { buildFoam, shoreline } from '../src/world/terrainMesh';
import { SHOULDER, terrainHeight } from '../src/world/terrain';
import { assignSlots, emittersInChunk, type Emitter } from '../src/world/sea/emitters';
import { ROUTES, berthAt, berthsNear, positionAt } from '../src/world/sea/fleet';
import { COARSE_GRID, FINE_GRID, ringRadii, segmentAngle, snapYaw, waterGeometry } from '../src/world/sea/grid';
import { rockEdge, rocksInChunk } from '../src/world/sea/rocks';
import { ACROSS_MIN, ACROSS_STEP, COLUMNS, ROW, ROWS, fieldRow, rowSlot, waterlineX } from '../src/world/sea/shoreField';
import { SURF_SPACING, SURF_TILE, runUp, surfCycle, surfLag } from '../src/world/sea/surf';
import { chopData, foamData } from '../src/world/sea/textures';
import { ORIGIN_WRAP } from '../src/world/sea/uniforms';
import { WASH_LEVELS, washProfile } from '../src/world/sea/wash';
import { waterFragment } from '../src/world/sea/waterFragment';
import { WAVES, WAVE_TILE, meshFade, swellHeight, waveNumbers } from '../src/world/sea/waves';
import { BREATH, SURFACED, whaleAt } from '../src/world/sea/whale';

describe('swell', () => {
  it('is unchanged when the render origin jumps', () => {
    for (const [x, z, t] of [[0, 0, 0], [135.2, -871.5, 12.4], [-40, 502, 301]] as const) {
      expect(swellHeight(x, z + WAVE_TILE, t)).toBeCloseTo(swellHeight(x, z, t), 6);
    }
  });

  it('only runs towards the coast', () => {
    for (const wave of WAVES) expect(waveNumbers(wave).kx).toBeLessThan(0);
  });

  it('drops waves the mesh is too coarse to carry', () => {
    expect(meshFade(20, 1)).toBe(1);
    expect(meshFade(20, 12)).toBe(0);
    expect(swellHeight(10, 20, 3, 1000)).toBeCloseTo(0, 10);
  });
});

describe('surf', () => {
  it('repeats on tiles that the origin wrap divides into', () => {
    expect(ORIGIN_WRAP % SURF_TILE).toBe(0);
    expect(ORIGIN_WRAP % (ROW * ROWS)).toBe(0);
    expect(surfLag(1234 + SURF_TILE)).toBeCloseTo(surfLag(1234), 6);
  });

  it('moves crests towards the shore', () => {
    const later = 0.5;
    // The same phase is found nearer the shore a moment later.
    const speed = SURF_SPACING / 7.5;
    expect(surfCycle(30 - speed * later, 800, 10 + later)).toBeCloseTo(surfCycle(30, 800, 10), 6);
  });

  it('rushes up fast and drains slowly', () => {
    expect(runUp(0)).toBe(0);
    expect(runUp(0.13)).toBeCloseTo(1, 5);
    expect(runUp(0.4)).toBeGreaterThan(0.4);
    expect(runUp(0.95)).toBe(0);
  });
});

describe('water grid', () => {
  it('reaches the horizon with rings that only widen', () => {
    for (const shape of [FINE_GRID, COARSE_GRID]) {
      const radii = ringRadii(shape);
      expect(radii.at(-1)).toBe(shape.far);
      for (let i = 1; i < radii.length - 1; i++) expect(radii[i]! - radii[i - 1]!).toBeGreaterThan(0);
    }
  });

  it('faces up and stays within the triangle budget', () => {
    const geometry = waterGeometry(FINE_GRID);
    const position = geometry.getAttribute('position').array;
    const index = geometry.getIndex()!.array;
    expect(index.length / 3).toBeLessThan(150_000);
    const o = (FINE_GRID.segments + 1) * 6 * 6;
    const [a, b, c] = [index[o * 3]!, index[o * 3 + 1]!, index[o * 3 + 2]!].map((i) =>
      [position[i * 3]!, position[i * 3 + 2]!] as const);
    const up = (b![1] - a![1]) * (c![0] - a![0]) - (b![0] - a![0]) * (c![1] - a![1]);
    expect(up).toBeGreaterThan(0);
  });

  it('turns only in whole segments', () => {
    const turned = snapYaw(1.2345, FINE_GRID) / segmentAngle(FINE_GRID);
    expect(turned).toBeCloseTo(Math.round(turned), 8);
  });
});

describe('shore field', () => {
  const straight = (): number => 50;

  it('measures signed distance from a straight coast', () => {
    const row = fieldRow(100, straight, []);
    for (let j = 0; j < COLUMNS; j += 7) {
      expect(row[j * 3]).toBeCloseTo(ACROSS_MIN + j * ACROSS_STEP, 4);
      expect(row[j * 3 + 1]).toBeGreaterThan(300);
    }
  });

  it('finds a headland that is nearer than the shore straight across', () => {
    const headland = (k: number): number => (k >= 105 ? 90 : 50);
    const row = fieldRow(100, headland, []);
    const column = (45 - ACROSS_MIN) / ACROSS_STEP;
    expect(row[Math.round(column) * 3]!).toBeLessThan(40);
  });

  it('measures to the edge of a rock', () => {
    const row = fieldRow(100, straight, [{ kind: 'stack', s: 100 * ROW, u: 0, x: 90, radius: 10 }]);
    const column = (40 - ACROSS_MIN) / ACROSS_STEP;
    expect(row[column * 3 + 1]).toBeCloseTo(-10, 4);
  });

  it('wraps rows into the ring, also behind the start', () => {
    expect(rowSlot(-1)).toBe(ROWS - 1);
    expect(rowSlot(ROWS + 3)).toBe(3);
  });

  it('puts the waterline where the cliff meets the sea', () => {
    for (let s = 100; s < 4000; s += 370) {
      expect(waterlineX(s)).toBeCloseTo(sceneX(s, SHOULDER + shoreline(s)), 6);
      expect(Math.abs(terrainHeight(s, SHOULDER + shoreline(s)))).toBeLessThan(1.2);
    }
  });
});

describe('rocks and spray', () => {
  it('rings every sea stack and arch the geology draws', () => {
    let found = 0;
    for (let index = 0; index < 60; index++) {
      for (const form of landformsInChunk(index)) {
        const near = rocksInChunk(index).filter((r) => r.kind === 'stack' && Math.abs(r.s - form.s) < 80);
        expect(near.length).toBeGreaterThanOrEqual(landformParts(form).length);
        for (const rock of near) expect(rock.u).toBeGreaterThan(SHOULDER + 15);
        found++;
      }
    }
    expect(found).toBeGreaterThan(3);
  }, 30_000);

  it('is repeatable', () => {
    expect(rocksInChunk(7)).toEqual(rocksInChunk(7));
    expect(emittersInChunk(7)).toEqual(emittersInChunk(7));
  });

  it('throws no cliff spray on sandy beaches', () => {
    const all = Array.from({ length: 120 }, (_, i) => emittersInChunk(i)).flat();
    const cliffs = all.filter((e) => e.offshore === 0);
    expect(cliffs.length).toBeGreaterThan(100);
    expect(cliffs.filter((e) => coveFactor(e.s) > 0.35)).toEqual([]);
  });

  it('gives every emitter its own identity', () => {
    const all = Array.from({ length: 60 }, (_, i) => emittersInChunk(i)).flat();
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
  });

  it('keeps an emitter in its slot while it stays near', () => {
    const at = (id: number, s: number): Emitter => ({ id, s, x: 0, offshore: 0, power: 1 });
    const first = assignSlots([null, null], [at(1, 10), at(2, 20), at(3, 500)], 0);
    expect(first.map((e) => e?.id)).toEqual([1, 2]);
    const next = assignSlots(first, [at(2, 20), at(3, 120), at(1, 10)], 110);
    expect(next[1]?.id).toBe(2);
    expect(next[0]?.id).toBe(3);
  });
});

describe('wash', () => {
  it('lies on the cliff face from the top down', () => {
    const face = [{ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 14, y: -3 }];
    const profile = washProfile(face);
    expect(profile).toHaveLength(WASH_LEVELS.length);
    profile.forEach((point, i) => {
      if (i > 0) expect(point.x).toBeGreaterThanOrEqual(profile[i - 1]!.x);
    });
    expect(profile[0]!.x).toBeCloseTo(10 - 4.4 + 0.3, 5);
  });

  it('builds sound strips for near chunks only', () => {
    const foam = buildFoam(1200, 0)!;
    expect(foam.position.every(Number.isFinite)).toBe(true);
    expect(Math.max(...foam.index)).toBeLessThan(foam.position.length / 3);
    expect(buildFoam(1200, 1)).toBeNull();
  });
});

describe('fleet', () => {
  it('stays out at sea', () => {
    for (let carS = 0; carS < 60_000; carS += 2500) {
      for (const berth of berthsNear(carS)) {
        for (const time of [0, 300, 4000]) {
          const at = positionAt(berth, time);
          if (berth.kind === 'buoy') expect(at.x).toBeGreaterThan(waterlineX(at.s) + 40);
          else expect(at.x - roadX(at.s)).toBeGreaterThan(160);
        }
      }
    }
  });

  it('sails without jumps and heads the way it moves', () => {
    const route = ROUTES[0]!;
    const berth = Array.from({ length: 30 }, (_, i) => berthAt(route, i)).find((b) => b !== null)!;
    for (let t = 0; t < 900; t += 11) {
      const a = positionAt(berth, t);
      const b = positionAt(berth, t + 0.1);
      const moved = Math.hypot(b.x - a.x, b.s - a.s);
      expect(moved).toBeLessThan(berth.speed * 0.2);
      expect(((b.x - a.x) * a.dx - (b.s - a.s) * a.dz) / moved).toBeGreaterThan(0.99);
    }
  });
});

describe('generated textures', () => {
  it('fills the chop and foam maps', () => {
    for (const data of [chopData(64, 20), foamData(64)]) {
      expect(data).toHaveLength(64 * 64 * 4);
      const reds = data.filter((_, i) => i % 4 === 0);
      expect(Math.max(...reds) - Math.min(...reds)).toBeGreaterThan(80);
    }
  });
});

describe('whale', () => {
  it('shows its back for part of each breath and stays offshore', () => {
    let up = 0;
    for (let t = 0; t < 210; t += 0.5) {
      const whale = whaleAt(t, 3000);
      expect(whale.x).toBeGreaterThan(waterlineX(whale.s) + 60);
      if (whale.breath !== null) up++;
      else expect(whale.y).toBeLessThan(-5);
    }
    expect(up / 420).toBeCloseTo(SURFACED / BREATH, 1);
  });
});

describe('foam collar', () => {
  it('lies outside the drawn stone of every sea stack', () => {
    let checked = 0;
    for (let index = 0; index < 60; index++) {
      for (const form of landformsInChunk(index).filter((f) => f.kind === 'stacks')) {
        const position = landformGeometry(form, 0).getAttribute('position');
        const parts = landformParts(form);
        const each = position.count / parts.length;
        parts.forEach((part, i) => {
          const x = sceneX(form.s, form.u) + part.dx;
          const s = form.s - part.dz;
          const rock = rocksInChunk(index).find((r) => r.kind === 'stack' && r.x === x && r.s === s)!;
          for (let v = i * each; v < (i + 1) * each; v++) {
            if (Math.abs(position.getY(v)) > 0.7) continue;
            const dx = position.getX(v) - x;
            const ds = -position.getZ(v) - s;
            // Half a metre of stone may overlap the foam, no more.
            expect(rockEdge(rock, Math.atan2(ds, dx))).toBeGreaterThan(Math.hypot(dx, ds) - 0.5);
            checked++;
          }
        });
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});

describe('water texture tiles', () => {
  it('all divide the render origin step, so a jump never shows', () => {
    const tiles = [...waterFragment.matchAll(/\bp(?:\.(?:x|y|yx))?\s*\/\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    expect(tiles.length).toBeGreaterThan(15);
    expect(tiles.filter((tile) => !Number.isInteger(1920 / tile))).toEqual([]);
  });
});

describe('arch foam', () => {
  it('lies outside the drawn stone of both legs', () => {
    let checked = 0;
    for (let index = 0; index < 60; index++) {
      for (const form of landformsInChunk(index).filter((f) => f.kind === 'arch')) {
        const position = landformGeometry(form, 0).getAttribute('position');
        const rocks = rocksInChunk(index).filter((r) => r.kind === 'stack');
        for (let v = 0; v < position.count; v++) {
          if (Math.abs(position.getY(v)) > 0.5) continue;
          const x = position.getX(v);
          const s = -position.getZ(v);
          const covered = rocks.some((r) =>
            Math.hypot(x - r.x, s - r.s) < rockEdge(r, Math.atan2(s - r.s, x - r.x)) + 0.5);
          expect(covered).toBe(true);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });
});
