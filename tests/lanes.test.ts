import { describe, expect, it } from 'vitest';
import {
  BASE_HALF_WIDTH, LANE_WIDTH, barrierLand, barrierSea, extraWidth, halfWidth, laneCentre, laneCount, laneEndAhead,
  narrow, openLanes, sceneX, widen,
} from '../src/world/lanes';
import { buildChunk } from '../src/world/buildChunk';
import { GT3 } from '../src/car/catalog/gt3';
import { spawn, stepCar } from '../src/car/physics';
import { layoutChunk } from '../src/world/landmarks/roadside/layout';
import type { SignAtlas } from '../src/world/landmarks/roadside/signAtlas';
import { CHUNK_LENGTH, INSTANCE_STRIDE, SCATTER_KINDS } from '../src/world/chunkTypes';
import { lateralX, roadY, toRoadCoords } from '../src/world/road';
import { ROAD_DATA_SIZE } from '../src/world/terrainMesh';
import { SHOULDER, onBridge, surfaceHeight, terrainHeight } from '../src/world/terrain';

const SUN = [0.62, 0.22, -0.75] as const;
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

  it('is visibly wide: over 200 km at least 6% has three open lanes and at least 20% two', () => {
    const metres = [0, 0, 0, 0];
    for (let s = 0; s < 200_000; s += 5) metres[openLanes(s)]! += 5;
    expect(metres[3]! / 200_000).toBeGreaterThanOrEqual(0.06);
    expect(metres[2]! / 200_000).toBeGreaterThanOrEqual(0.2);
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

describe('whole lanes', () => {
  // Every taper, as the lane counts either side of a run of part-width road.
  const tapers: { from: number; to: number; start: number; end: number }[] = [];
  let start = -1;
  let before = 1;
  for (let s = 0; s < 200_000; s += 2) {
    const n = laneCount(s);
    const whole = Math.abs(n - Math.round(n)) < 1e-9;
    if (!whole && start < 0) start = s - 2;
    if (whole && start >= 0) {
      tapers.push({ from: before, to: Math.round(n), start, end: s });
      start = -1;
    }
    if (whole) before = Math.round(n);
  }

  it('never widens part of the way and back', () => {
    expect(tapers.length).toBeGreaterThan(50);
    const peaks = tapers.filter((t) => Math.abs(t.to - t.from) !== 1).map((t) => `s=${t.start}: ${t.from}->${t.to}`);
    expect(peaks).toEqual([]);
  });

  it('gives every closing lane full-width road for all three arrows, in both directions', () => {
    const short: string[] = [];
    for (const t of tapers) {
      // Going up the road a closing taper ends lanes; going down, an opening one does.
      const [wide, from, to] = t.to < t.from ? [t.from, t.start - 160, t.start] : [t.to, t.end, t.end + 160];
      for (let s = from; s <= to; s += 2) {
        if (laneCount(s) !== wide) {
          short.push(`s=${t.start} ${t.from}->${t.to}`);
          break;
        }
      }
    }
    expect(short).toEqual([]);
  });
});

describe('a wide road', () => {
  const wide = range(1000, 60_000, 5).find((s) => openLanes(s) === 3 && openLanes(s + 300) === 3)!;
  const edgeLine = (s: number): number => 3.9 + extraWidth(s);

  it('drums only on the strips beside the real edge lines', () => {
    const rumbleAt = (u: number): number => {
      const start = { ...spawn(wide, u), vf: 20 };
      return stepCar(start, { steer: 0, throttle: 0, brake: 0, handbrake: false, shiftUp: false, shiftDown: false },
        { spec: GT3.spec, assist: 'full', transmission: 'auto' }, 1 / 120).telemetry.rumble;
    };
    expect(rumbleAt(4.2 + extraWidth(wide) - 0.84)).toBe(1);
    expect(rumbleAt(-(4.2 + extraWidth(wide) - 0.84))).toBe(-1);
    // The old narrow-road strip position is now the middle of a lane.
    expect(rumbleAt(4.2 - 0.84)).toBe(0);
    expect(rumbleAt(laneCentre(1))).toBe(0);
  });

  it('keeps reflector studs and verge gravel outside the edge lines', () => {
    const atlas: SignAtlas = { texture: null as never, cell: () => ({ rect: [0, 0, 1, 1], width: 1, height: 1 }) };
    const index = Math.floor(wide / CHUNK_LENGTH) + 1;
    const s0 = index * CHUNK_LENGTH;
    const inLanes: string[] = [];
    for (const item of layoutChunk(index, atlas, SUN).items) {
      if (item.pool !== 'stud' && item.pool !== 'pebble') continue;
      const s = s0 - item.matrix.elements[14]!;
      const { u } = toRoadCoords(item.matrix.elements[12]!, -s);
      if (Math.abs(u) > 1 && Math.abs(u) < edgeLine(s) + 0.1) inLanes.push(`${item.pool} s=${s.toFixed(1)} u=${u.toFixed(2)}`);
    }
    expect(inLanes).toEqual([]);
  });
});

describe('a wide chunk', () => {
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
