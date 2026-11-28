import { describe, expect, it } from 'vitest';
import { CHUNK_LENGTH } from '../src/world/chunkTypes';
import { rocksForChunk } from '../src/world/geology/placements';
import { isBuiltOn } from '../src/world/landmarks/clearing';
import { grazeShift } from '../src/world/landmarks/material';
import { drivewayFor, trackDistance } from '../src/world/landmarks/placement';
import { grazersIn } from '../src/world/landmarks/roadside/pasture';
import { POLE_U, polesBetween, signsBetween } from '../src/world/landmarks/roadside/schedule';
import { sceneCoords } from '../src/world/lanes';
import { siteInCell, sitesBetween } from '../src/world/sites';

describe('driveways and stock', () => {
  it('have no utility pole standing in them', () => {
    for (const s of polesBetween(0, 62_000)) {
      for (const site of sitesBetween(s - 60, s + 60)) {
        const track = drivewayFor(site);
        if (track) expect(trackDistance(track, s, POLE_U)).toBeGreaterThan(2.2);
      }
    }
  });

  it('keep the wires in step: a moved pole stays near its slot', () => {
    for (const s of polesBetween(0, 62_000)) {
      expect(Math.abs(s - (Math.round((s - 7) / 40) * 40 + 7))).toBeLessThan(7);
    }
  });

  it('have no boulder standing in a driveway or around a grazing animal', () => {
    // Chunks holding the cases found on screen: the chapel and ranch tracks and the sheep.
    const chunks = [19581, 21465, 46231].map((s) => Math.floor(s / CHUNK_LENGTH));
    for (const index of chunks.flatMap((i) => [i - 1, i, i + 1])) {
      const grazers = grazersIn(index);
      const sites = sitesBetween(index * CHUNK_LENGTH - 60, (index + 1) * CHUNK_LENGTH + 60);
      for (const rock of rocksForChunk(index, 0)) {
        // Driveways and grazers are placed in narrow-road offsets.
        const { s, u } = sceneCoords(rock.matrix[12]!, rock.matrix[14]!);
        const reach = (Math.abs(rock.matrix[0]!) + Math.abs(rock.matrix[8]!)) / 2;
        if (reach > 4) continue;
        for (const site of sites) {
          const track = drivewayFor(site);
          if (track) expect(trackDistance(track, s, u)).toBeGreaterThan(1.2);
        }
        for (const g of grazers) expect(Math.hypot(g.s - s, g.u - u)).toBeGreaterThan(1);
      }
    }
  });
});

describe('lighthouse approach', () => {
  const site = siteInCell(3);

  it('keeps tall trees out of the view from the road, but not grass', () => {
    expect(site.kind).toBe('lighthouse');
    // Halfway along the line of sight from 75 m back down the road.
    const s = site.s - 37;
    const u = (6 + site.u) / 2;
    expect(isBuiltOn([site], 'pine', s, u, 1)).toBe(true);
    expect(isBuiltOn([site], 'grass', s, u, 1)).toBe(false);
    expect(isBuiltOn([site], 'pine', site.s + 60, u, 1)).toBe(false);
  });

  it('puts the name sign well before the compound', () => {
    const sign = signsBetween(site.s - 250, site.s)
      .find((x) => x.face.kind === 'place' && x.face.place === 'lighthouse');
    expect(sign).toBeDefined();
    expect(site.s - sign!.s).toBeGreaterThan(120);
  });
});

describe('grazing animals', () => {
  it('keep their own time when the instance window moves', () => {
    const turn = Math.PI * 2;
    const s = 12_345.6;
    // The shader's phase is z * 0.9 - shift, with z relative to the anchor.
    const phase = (anchor: number): number => (((anchor - s) * 0.9 - grazeShift(anchor)) % turn + turn) % turn;
    expect(phase(12_240)).toBeCloseTo(phase(12_360), 6);
    expect(phase(0)).toBeCloseTo(phase(48_000), 6);
  });
});
