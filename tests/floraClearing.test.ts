import { describe, expect, it } from 'vitest';
import { BLADE_STRIDE, TILE_LENGTH, buildGrassTile } from '../src/world/flora/grassTile';
import { treeShape } from '../src/world/flora/treeShape';
import { drivewayFor, onTrack } from '../src/world/landmarks/placement';
import { toRoadCoords } from '../src/world/road';
import { sitesBetween } from '../src/world/sites';

const SUN = [0.6, 0.25, -0.75] as const;

describe('driveways', () => {
  it('stay clear of 3D grass', () => {
    const driven = sitesBetween(0, 30000).flatMap((site) => {
      const track = drivewayFor(site);
      return track ? [track] : [];
    }).slice(0, 6);
    expect(driven.length).toBeGreaterThan(0);
    let nearby = 0;
    for (const track of driven) {
      const from = Math.floor((track.end.s - 4) / TILE_LENGTH);
      const to = Math.floor((track.mouth.s + 4) / TILE_LENGTH);
      for (let tile = from; tile <= to; tile++) {
        const { data } = buildGrassTile(tile, SUN);
        for (let i = 0; i < data.length; i += BLADE_STRIDE) {
          const s = tile * TILE_LENGTH - data[i + 2]!;
          const { u } = toRoadCoords(data[i]!, -s);
          expect(onTrack(track, s, u, 1.9)).toBe(false);
          nearby++;
        }
      }
    }
    // The verges around the tracks are still grown.
    expect(nearby).toBeGreaterThan(500);
  });
});

describe('tree shapes', () => {
  it('differ between neighbours: two forms, mirrored or not', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const { variant, depth } = treeShape(i / 40);
      seen.add(`${variant}${Math.sign(depth)}`);
      expect(Math.abs(depth)).toBeGreaterThan(0.7);
      expect(Math.abs(depth)).toBeLessThan(1.25);
    }
    expect(seen.size).toBe(4);
  });
});
