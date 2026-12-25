import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { openView } from '../src/patrol/town/ground';
import { town } from '../src/patrol/town/layout';
import { sampleAt } from '../src/patrol/town/path';

const t = town();

describe('the chase camera and walls', () => {
  it('stops short of a sound wall', () => {
    for (const wall of t.walls.filter((w) => w.kind === 'sound' && w.path.length > 60).slice(0, 30)) {
      const p = sampleAt(wall.path, wall.path.length / 2);
      const nx = -p.tz, nz = p.tx;
      for (const side of [1, -1]) {
        const open = openView(p.x + nx * side * 3, p.z + nz * side * 3, p.x - nx * side * 5, p.z - nz * side * 5);
        expect(open * 8).toBeGreaterThan(1.5);
        expect(open * 8).toBeLessThan(3 - wall.radius);
      }
    }
  });

  it('never ends up inside a house', () => {
    for (const lot of t.lots.slice(0, 200)) {
      const x = lot.x + Math.sin(lot.yaw) * (lot.hd + 1.5), z = lot.z + Math.cos(lot.yaw) * (lot.hd + 1.5);
      const open = openView(x, z, lot.x, lot.z);
      expect(open * (lot.hd + 1.5)).toBeLessThan(1.5);
    }
  });

  it('stops short of the landmarks too, but not of a pump or a post', () => {
    const wide = t.sites.flatMap((s) => s.solids).filter((b) => Math.min(b.hw, b.hd) >= 2);
    expect(wide.length).toBeGreaterThan(10);
    for (const box of wide) expect(openView(box.x + Math.sin(box.yaw) * (box.hd + 2), box.z + Math.cos(box.yaw) * (box.hd + 2), box.x, box.z)).toBeLessThan(1);
  });

  it('has the whole view on an open street', () => {
    const road = t.roads.find((r) => r.cls === 'arterial' && r.path.length > 300)!;
    const a = sampleAt(road.path, 150), b = sampleAt(road.path, 143);
    expect(openView(a.x, a.z, b.x, b.z)).toBe(1);
  });
});
