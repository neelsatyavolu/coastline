import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

import { clearanceAt } from '../src/patrol/town/ground';
import { town } from '../src/patrol/town/layout';
import { parkedCars } from '../src/patrol/town/parked';

describe('cruisers at the police station', () => {
  const cruisers = parkedCars().filter((p) => p.police);
  const station = town().sites.find((s) => s.kind === 'police')!;

  it('stand in four bays in front of it, between the building and the street', () => {
    expect(cruisers).toHaveLength(4);
    for (const c of cruisers) {
      const ahead = (c.x - station.x) * Math.sin(station.yaw) + (c.z - station.z) * Math.cos(station.yaw);
      expect(ahead).toBeGreaterThan(station.hd);
      expect(ahead).toBeLessThan(station.front + station.hd);
    }
  });

  it('are solid, and overlap nothing else parked', () => {
    for (const c of cruisers) {
      expect(clearanceAt(c.x, c.z)).toBeLessThan(0);
      for (const other of parkedCars()) if (other !== c) expect(Math.hypot(other.x - c.x, other.z - c.z)).toBeGreaterThan(2.7);
    }
  });
});
