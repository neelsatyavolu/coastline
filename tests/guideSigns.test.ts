import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { nearestRoad } from '../src/patrol/town/ground';
import { guideStands } from '../src/patrol/town/guideSigns';
import { town } from '../src/patrol/town/layout';

describe('the overhead signs', () => {
  const t = town();
  const signs = guideStands(t);

  it('stand on the highways and name the junction ahead', () => {
    expect(signs.length).toBeGreaterThan(10);
    for (const sign of signs) {
      const road = t.roads[nearestRoad(sign.x, sign.z, 5)!.road]!;
      expect(road.cls).toBe('highway');
      // The junction with that street is ahead of the traffic reading it, not behind.
      const ahead = [t.nodes[road.from]!, t.nodes[road.to]!].filter((n) => n.roads.some((id) => t.roads[id]!.name === sign.name))
        .map((n) => (n.x - sign.x) * Math.sin(sign.heading) - (n.z - sign.z) * Math.cos(sign.heading));
      expect(Math.max(...ahead)).toBeGreaterThan(100);
    }
  });
});
