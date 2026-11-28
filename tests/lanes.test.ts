import { describe, expect, it } from 'vitest';
import {
  BASE_HALF_WIDTH, LANE_WIDTH, barrierLand, barrierSea, extraWidth, halfWidth, laneCentre, laneCount, laneEndAhead,
  narrow, openLanes, sceneX, widen,
} from '../src/world/lanes';
import { buildChunk } from '../src/world/buildChunk';
import { CHUNK_LENGTH, INSTANCE_STRIDE, SCATTER_KINDS } from '../src/world/chunkTypes';
import { lateralX, roadY, toRoadCoords } from '../src/world/road';
import { ROAD_DATA_SIZE } from '../src/world/terrainMesh';
import { SHOULDER, onBridge, surfaceHeight, terrainHeight } from '../src/world/terrain';

const range = (from: number, to: number, step: number): number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe('lane schedule', () => {
  it('starts with one lane each way', () => {
    expect(laneCount(0)).toBe(1);
    for (const s of range(-200, 900, 5)) expect(laneCount(s)).toBe(1);
  });

  it('tapers no faster than one lane per 160 m of smoothstep', () => {
    let worst = 0;
    for (let s = 0; s < 200_000; s += 5) worst = Math.max(worst, Math.abs(laneCount(s + 5) - laneCount(s)));
    expect(worst).toBeLessThanOrEqual((5 * 1.5) / 160 + 1e-9);
  });

  it('keeps one lane on every bridge', () => {
    for (let s = 0; s < 200_000; s += 5) if (onBridge(s)) expect(laneCount(s)).toBe(1);
  });

  it('stays between one and three lanes and reaches three early on', () => {
    let three = false;
    for (let s = 0; s < 200_000; s += 5) {
      const n = laneCount(s);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(3);
      if (s < 30_000 && openLanes(s) === 3) three = true;
    }
    expect(three).toBe(true);
  });

  it('only counts a lane as open once it is full width', () => {
    for (let s = 0; s < 60_000; s += 7) expect(openLanes(s)).toBe(Math.floor(laneCount(s) + 1e-6));
  });
});

describe('width', () => {
  it('derives every edge from the lane count', () => {
    for (const s of range(0, 40_000, 37)) {
      const extra = (laneCount(s) - 1) * LANE_WIDTH;
      expect(extraWidth(s)).toBeCloseTo(extra, 12);
      expect(halfWidth(s)).toBeCloseTo(BASE_HALF_WIDTH + extra, 12);
      expect(barrierSea(s)).toBeCloseTo(6.7 + extra, 12);
      expect(barrierLand(s)).toBeCloseTo(-7.6 - extra, 12);
    }
    expect(laneCentre(0)).toBeCloseTo(1.9);
    expect(laneCentre(2)).toBeCloseTo(8.9);
  });

  it('narrow undoes widen exactly', () => {
    for (const s of range(0, 40_000, 53)) {
      for (const v of range(-60, 60, 0.25)) expect(Math.abs(narrow(s, widen(s, v)) - v)).toBeLessThan(1e-9);
    }
  });

  it('puts the old road edge and barriers on the new ones', () => {
    for (const s of range(0, 40_000, 41)) {
      expect(widen(s, BASE_HALF_WIDTH)).toBeCloseTo(halfWidth(s), 9);
      expect(widen(s, -BASE_HALF_WIDTH)).toBeCloseTo(-halfWidth(s), 9);
      expect(widen(s, 6.7)).toBeCloseTo(barrierSea(s), 9);
      expect(widen(s, -7.6)).toBeCloseTo(barrierLand(s), 9);
      expect(sceneX(s, 3)).toBeCloseTo(lateralX(s, widen(s, 3)), 9);
    }
  });

  it('rides on the paved road across every lane', () => {
    const wide = range(0, 30_000, 5).find((s) => openLanes(s) === 3)!;
    for (const u of [-11, -8, -4, 0, 4, 8, 11]) {
      const v = narrow(wide, u);
      expect(Math.abs(v)).toBeLessThan(SHOULDER);
      expect(surfaceHeight(wide, u)).toBeCloseTo(terrainHeight(wide, v) + 0.09, 6);
    }
  });
});

describe('lane ends', () => {
  it('finds where the outer lane starts to close, in both directions', () => {
    let checked = 0;
    for (let s = 1000; s < 60_000; s += 23) {
      const n = openLanes(s);
      for (const dir of [1, -1] as const) {
        const ahead = laneEndAhead(s, dir);
        if (n === 1) expect(ahead).toBe(Infinity);
        if (!Number.isFinite(ahead)) continue;
        checked++;
        expect(laneCount(s + dir * (ahead - 0.5))).toBeGreaterThanOrEqual(n - 1e-6);
        expect(laneCount(s + dir * (ahead + 2))).toBeLessThan(n);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('drops one lane at a time, with full-width road where its arrows go', () => {
    for (let s = 0; s < 200_000; s += 5) {
      for (const dir of [1, -1] as const) {
        const ahead = laneEndAhead(s, dir);
        if (ahead > 40 && ahead < 160) expect(laneCount(s), `s=${s}`).toBe(openLanes(s));
      }
    }
  });
});

describe('a wide chunk', () => {
  const SUN = [0.62, 0.22, -0.75] as const;
  const wideAt = range(0, 30_000, 5).find((s) => openLanes(s) === 3 && openLanes(s + CHUNK_LENGTH) === 3)!;
  const index = Math.ceil(wideAt / CHUNK_LENGTH);
  const chunk = buildChunk(index, 0, SUN);
  const s0 = index * CHUNK_LENGTH;

  it('paves every lane and tells the shader how many there are', () => {
    const { position, uv, data } = chunk.road;
    for (let v = 0; v < position.length / 3; v++) {
      const s = s0 - position[v * 3 + 2]!;
      const { u } = toRoadCoords(position[v * 3]!, -s);
      expect(Math.abs(u - uv![v * 2]!)).toBeLessThan(1e-3);
      expect(data![v * ROAD_DATA_SIZE + 1]).toBeCloseTo(laneCount(s), 5);
    }
    const widest = Math.max(...Array.from({ length: uv!.length / 2 }, (_, v) => Math.abs(uv![v * 2]!)));
    expect(widest).toBeCloseTo(halfWidth(s0) + 0.5, 3);
  });

  it('keeps the ground under the road and plants nothing on it', () => {
    const { position } = chunk.terrain;
    for (let v = 0; v < position.length / 3; v++) {
      const s = s0 - position[v * 3 + 2]!;
      const { u } = toRoadCoords(position[v * 3]!, -s);
      if (Math.abs(u) < halfWidth(s)) expect(position[v * 3 + 1]!).toBeLessThan(roadY(s) + 0.01);
    }
    let planted = 0;
    for (const kind of SCATTER_KINDS) {
      const list = chunk.scatter[kind];
      if (!list) continue;
      for (let i = 0; i < list.length; i += INSTANCE_STRIDE) {
        const s = s0 - list[i + 2]!;
        expect(Math.abs(toRoadCoords(list[i]!, -s).u), kind).toBeGreaterThan(halfWidth(s) + 0.3);
        planted++;
      }
    }
    expect(planted).toBeGreaterThan(0);
  });
});
