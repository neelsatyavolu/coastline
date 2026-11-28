import { describe, expect, it } from 'vitest';
import { buildChunk } from '../src/world/buildChunk';
import { CHUNK_LENGTH, INSTANCE_STRIDE } from '../src/world/chunkTypes';
import { clearForLandmarks, isBuiltOn } from '../src/world/landmarks/clearing';
import { herd } from '../src/world/landmarks/herd';
import { createKit } from '../src/world/landmarks/kit';
import { PADDOCK } from '../src/world/landmarks/models/ranch';
import { drivewayFor, modelFor, stanceOf, toWorld } from '../src/world/landmarks/placement';
import { layoutChunk } from '../src/world/landmarks/roadside/layout';
import { FENCE_U, fenceBetween, grazersIn } from '../src/world/landmarks/roadside/pasture';
import {
  BRIDGE_NAMES, POLE_U, advisorySpeed, curveStartsAt, polesBetween, signsBetween, stoneWallAt,
} from '../src/world/landmarks/roadside/schedule';
import type { SignAtlas } from '../src/world/landmarks/roadside/signAtlas';
import { S } from '../src/world/landmarks/surfaces';
import { BARRIER_LAND, BARRIER_SEA, roadCurvature, toRoadCoords } from '../src/world/road';
import { siteInCell } from '../src/world/sites';
import { onBridge } from '../src/world/terrain';
import { bendsBetween } from '../src/world/bends';

const SUN = [0.76, 0.22, -0.61] as const;
const atlas: SignAtlas = {
  texture: null as never,
  cell: () => ({ rect: [0, 0, 1, 1], width: 1, height: 1 }),
};

describe('road signs', () => {
  const signs = signsBetween(0, 20_000);

  it('are the same however the road is cut into chunks', () => {
    const pieces = Array.from({ length: 20_000 / CHUNK_LENGTH + 1 }, (_, i) =>
      signsBetween(i * CHUNK_LENGTH, Math.min(20_000, (i + 1) * CHUNK_LENGTH))).flat();
    const key = (list: typeof signs): string[] => list.map((s) => `${s.s.toFixed(2)}:${s.u}:${s.face.kind}`).sort();
    expect(key(pieces)).toEqual(key(signs));
  });

  it('stand outside both barriers and off the bridges', () => {
    for (const sign of signs) {
      expect(sign.u > BARRIER_SEA + 0.4 || sign.u < BARRIER_LAND - 0.4).toBe(true);
      expect(onBridge(sign.s)).toBe(false);
    }
  });

  it('never hide one another', () => {
    for (const a of signs) {
      for (const b of signs) {
        if (a === b || Math.sign(a.u) !== Math.sign(b.u)) continue;
        const guide = a.face.kind === 'place' || a.face.kind === 'bridge';
        const other = b.face.kind === 'place' || b.face.kind === 'bridge' || b.face.kind === 'limit' || b.face.kind === 'warning';
        if (guide && other) expect(Math.abs(a.s - b.s)).toBeGreaterThanOrEqual(18);
      }
    }
  });

  it('warn of bends in the direction the road actually turns', () => {
    const warnings = signs.flatMap((s) => (s.face.kind === 'warning' && /^(curve|reverse)/.test(s.face.warning)
      ? [{ s: s.s, right: s.face.warning.endsWith('Right') }] : []));
    expect(warnings.length).toBeGreaterThan(5);
    for (const warning of warnings) {
      // The sign stands 75 m before the point where the bend begins.
      const start = warning.s + 75;
      const sharp = bendsBetween(start - 1, start + 1)[0];
      if (sharp) {
        expect(sharp.entry > 0).toBe(warning.right);
        continue;
      }
      expect(curveStartsAt(start)).toBe(true);
      expect(roadCurvature(start) > 0).toBe(warning.right);
    }
  });

  it('announce every sharp bend: sign and plate at 250 m, curve and speed at 75 m, chevrons through it', () => {
    const sharp = bendsBetween(0, 20_000);
    expect(sharp.length).toBeGreaterThan(4);
    const at = (s: number, kind: string): typeof signs => signs.filter((g) => Math.abs(g.s - s) < 0.01 && g.face.kind === kind);
    for (const bend of sharp) {
      const ahead = at(bend.start - 250, 'warning');
      expect(ahead.some((g) => g.face.kind === 'warning' && g.face.warning === (bend.entry > 0 ? 'windingRight' : 'windingLeft'))).toBe(true);
      expect(at(bend.start - 250, 'distance')).toHaveLength(1);
      const near = at(bend.start - 75, 'warning');
      expect(near.some((g) => g.face.kind === 'warning' && g.face.warning === (bend.entry > 0 ? 'reverseRight' : 'reverseLeft'))).toBe(true);
      const advisory = at(bend.start - 75, 'advisory')[0];
      expect(advisory?.face.kind === 'advisory' && advisory.face.mph).toBe(bend.mph);
      const chevrons = signs.filter((g) => g.face.kind === 'chevron' && g.s > bend.start && g.s < bend.end);
      expect(chevrons.length).toBeGreaterThanOrEqual(6);
      // No ordinary curve warning doubles up on the approach.
      const extra = signs.filter((g) => g.face.kind === 'warning' && !g.urgent && /^(curve|reverse)/.test(g.face.warning)
        && g.s > bend.start - 300 && g.s < bend.end);
      expect(extra).toHaveLength(0);
    }
  });

  it('advise a believable speed and use known creek names', () => {
    for (let s = 0; s < 20_000; s += 97) {
      expect(advisorySpeed(s)).toBeGreaterThanOrEqual(20);
      expect(advisorySpeed(s)).toBeLessThanOrEqual(45);
    }
    for (const sign of signs) if (sign.face.kind === 'bridge') expect(BRIDGE_NAMES[sign.face.name]).toBeDefined();
  });
});

describe('roadside', () => {
  it('walls some stretches but never a bridge', () => {
    let walled = 0;
    for (let s = 0; s < 30_000; s += 3) {
      if (!stoneWallAt(s)) continue;
      walled++;
      expect(onBridge(s)).toBe(false);
    }
    expect(walled).toBeGreaterThan(300);
    expect(walled).toBeLessThan(4000);
  });

  it('still draws a parapet in distant chunks', () => {
    let s = 200;
    while (!(stoneWallAt(s) && stoneWallAt(s + 20))) s += 10;
    const far = buildChunk(Math.floor((s + 10) / CHUNK_LENGTH), 1, SUN);
    expect(far.concrete).not.toBeNull();
  });

  it('shares one pole schedule between the scatter and the wires', () => {
    const chunk = buildChunk(1, 0, SUN);
    const list = chunk.scatter.pole ?? new Float32Array();
    const placed = Array.from({ length: list.length / INSTANCE_STRIDE }, (_, i) => CHUNK_LENGTH - list[i * INSTANCE_STRIDE + 2]!);
    expect(placed.map(Math.round)).toEqual(polesBetween(120, 240).map(Math.round));
    expect(POLE_U).toBeLessThan(BARRIER_LAND);
  });

  it('fences pasture beside ranches and keeps stock behind the wire', () => {
    const ranch = siteInCell(2);
    expect(fenceBetween(ranch.s - 60, ranch.s + 60).length).toBeGreaterThan(5);
    const index = Math.floor(ranch.s / CHUNK_LENGTH);
    const stock = [index - 1, index, index + 1].flatMap(grazersIn);
    expect(stock.length).toBeGreaterThan(3);
    for (const beast of stock) expect(beast.u).toBeLessThan(FENCE_U - 2);
  });

  it('lays out a chunk deterministically with finite transforms', () => {
    const a = layoutChunk(5, atlas, SUN);
    const b = layoutChunk(5, atlas, SUN);
    expect(a.items.length).toBe(b.items.length);
    expect(a.items.length).toBeGreaterThan(100);
    for (const item of a.items) expect(item.matrix.elements.every(Number.isFinite)).toBe(true);
  });
});

describe('sites', () => {
  it('face their driveways away from the barriers', () => {
    for (let cell = 0; cell < 80; cell++) {
      const site = siteInCell(cell);
      const track = drivewayFor(site);
      expect(modelFor(site)).toBeTruthy();
      if (!track) continue;
      for (const u of [track.mouth.u, track.end.u]) expect(u > BARRIER_SEA || u < BARRIER_LAND).toBe(true);
    }
  });

  it('place model-space points around the site centre', () => {
    const site = siteInCell(3);
    const stance = stanceOf(site);
    const [x, y, z] = toWorld(stance, [3, 2, 4]);
    expect(Math.hypot(x - stance.x, z - stance.z)).toBeCloseTo(5, 5);
    expect(y).toBeCloseTo(stance.y + 2, 5);
    expect(toRoadCoords(stance.x, stance.z).s).toBeCloseTo(site.s, 4);
  });

  it('keep plants out of buildings without touching the verge elsewhere', () => {
    const site = siteInCell(0);
    expect(isBuiltOn([site], 'pine', site.s, site.u, 8)).toBe(true);
    expect(isBuiltOn([site], 'pine', site.s + 200, site.u, 8)).toBe(false);
    expect(isBuiltOn([site], 'reflector', site.s, site.u, 1)).toBe(false);
    const index = Math.floor(site.s / CHUNK_LENGTH);
    const inside = new Float32Array([0, 0, -(site.s - index * CHUNK_LENGTH), 0, 1, 1, 0, 1]);
    inside[0] = stanceOf(site).x;
    expect(clearForLandmarks(index, { shrub: inside }).shrub).toHaveLength(0);
  });

  it('pen the cattle and keep the herd apart', () => {
    const stock = herd(2);
    expect(stock.cow.length).toBeGreaterThanOrEqual(4);
    expect(stock.sheep.length).toBeGreaterThanOrEqual(5);
    for (const beast of [...stock.cow, ...stock.horse]) {
      expect(beast.x).toBeGreaterThan(PADDOCK.x0);
      expect(beast.x).toBeLessThan(PADDOCK.x1);
      expect(beast.z).toBeLessThan(PADDOCK.z1);
    }
    expect(herd(2)).toEqual(stock);
  });
});

describe('modelling kit', () => {
  it('merges parts and leaves fine detail out of the distant model', () => {
    const kit = createKit();
    kit.box(S.white, [1, 1, 1], [0, 0, 0]);
    kit.fine(() => kit.box(S.red, [1, 1, 1], [3, 0, 0]));
    const near = kit.build();
    const far = kit.build(true);
    expect(near.getAttribute('position').count).toBe(72);
    expect(far.getAttribute('position').count).toBe(36);
    for (const name of ['normal', 'color', 'uv', 'surf', 'sway']) expect(near.getAttribute(name).count).toBe(72);
  });
});
