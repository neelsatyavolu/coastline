import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { junctionOutline } from '../src/patrol/town/junction';
import { PROFILES, town, type Road, type TownNode } from '../src/patrol/town/layout';
import { makePath } from '../src/patrol/town/path';

const street = (id: number, x: number, z: number) => ({ id, from: 0, to: id + 1, cls: 'local', path: makePath([0, 0, x, z]) }) as unknown as Road;
const tee = [street(0, 100, 0), street(1, 0, 100), street(2, -100, 0)];
const node = { id: 0, x: 0, z: 0, roads: [0, 1, 2], radius: 7 } as unknown as TownNode;

describe('junction outlines', () => {
  const outline = junctionOutline(node, tee, () => 5, 8, 3);

  it('are flat along the far side of a T', () => {
    expect(Math.min(...outline.map(([, z]) => z))).toBeCloseTo(-5);
  });

  it('round the corners between two streets', () => {
    const corner = outline.filter(([x, z]) => x > 5.01 && z > 5.01);
    expect(corner.length).toBeGreaterThan(2);
    expect(Math.min(...corner.map(([x, z]) => Math.hypot(x, z)))).toBeGreaterThan(Math.hypot(5, 5));
  });

  it('carry the kerb round the outside where the main road bends', () => {
    const bent = junctionOutline(node, [street(0, 100, 30), street(1, 0, 100), street(2, -100, 30)], () => 5, 8, 0);
    expect(Math.min(...bent.map(([, z]) => z))).toBeCloseTo(-5 / Math.cos(Math.atan(0.3)));
  });

  it('go round every junction in town once, so a fan from the centre fills them', () => {
    const t = town();
    for (const n of t.nodes.filter((q) => q.roads.length > 2)) {
      const points = junctionOutline(n, t.roads, (r) => PROFILES[r.cls].kerb, n.radius + 1, 4);
      let turned = 0;
      points.forEach(([x, z], i) => {
        const [px, pz] = points[(i + 1) % points.length]!;
        const a = Math.atan2(z - n.z, x - n.x), step = Math.atan2(pz - n.z, px - n.x) - a;
        const d = Math.atan2(Math.sin(step), Math.cos(step));
        // Two streets at a sharp angle overlap a little.
        expect(d, `junction ${n.id}`).toBeGreaterThan(-0.5);
        turned += d;
      });
      expect(turned).toBeCloseTo(Math.PI * 2);
    }
  });
});
