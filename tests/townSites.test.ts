import { describe, expect, it } from 'vitest';
import { buildTown, PROFILES, SegmentIndex } from '../src/patrol/town/layout';
import { rectDistance } from '../src/patrol/town/path';

const t = buildTown();
const roads = new SegmentIndex(t.roads.map((r) => r.path), 40);
t.roads.forEach((r) => roads.add(r.id));

describe('town sites', () => {
  it('finds room for every kind of landmark', () => {
    const kinds = new Set(t.sites.map((s) => s.kind));
    expect([...kinds].sort()).toEqual(['church', 'court', 'diner', 'fire', 'gas', 'library', 'playground', 'police', 'school', 'tower', 'vineyard']);
  });

  it('keeps the solid parts off every road and sidewalk', () => {
    for (const box of t.sites.flatMap((s) => s.solids)) {
      const c = Math.cos(box.yaw), s = Math.sin(box.yaw);
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]] as const) {
        const x = box.x + c * a * box.hw + s * b * box.hd, z = box.z - s * a * box.hw + c * b * box.hd;
        const hit = roads.nearest(x, z, 40);
        if (hit) expect(hit.distance).toBeGreaterThan(PROFILES[t.roads[hit.road]!.cls].walk);
      }
    }
  });

  it('builds nothing on top of a house, a mall or another site', () => {
    for (const site of t.sites) {
      for (const other of [...t.lots, ...t.sites]) {
        if (other === site || Math.hypot(other.x - site.x, other.z - site.z) > 120) continue;
        expect(rectDistance(other.x, other.z, site.x, site.z, site.hw, site.hd, site.yaw).distance).toBeGreaterThan(0);
      }
    }
  });

  it('puts the police station where the patrol starts', () => {
    const station = t.sites.find((s) => s.kind === 'police')!;
    expect(Math.hypot(station.x, station.z + 100)).toBeLessThan(150);
  });
});
