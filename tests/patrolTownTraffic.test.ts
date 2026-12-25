import { describe, expect, it, vi } from 'vitest';
import { PATROL } from '../src/car/catalog/patrol';
import { SUPRA } from '../src/car/catalog/supra';
import { STEP } from '../src/game/simulation';
import { createPursuit, rolling } from '../src/patrol/pursuit';
import { asTraffic } from '../src/patrol/roadside';
import { createTownTraffic } from '../src/patrol/town/traffic';

// These exercise the town; without a page the patrol world would be the highway.
vi.mock('../src/world/roadProfile', () => ({ patrolRoad: true, patrolWorld: 'town' }));

/** Contacts with traffic over this closing speed start to wreck the suspect. */
const DAMAGING = 10;

describe('town suspect in traffic', () => {
  it('brakes for queues and occupied junctions instead of ploughing through rush hour', () => {
    let damaging = 0;
    let wrecked = 0;
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    for (const seed of seeds) {
      const traffic = createTownTraffic(seed, 'busy');
      const contact = traffic.contact.bind(traffic);
      traffic.contact = (car, spec, pit) => {
        const hit = contact(car, spec, pit);
        if (hit && spec === SUPRA.spec && hit.impact > DAMAGING) damaging++;
        return hit;
      };
      const pursuit = createPursuit(traffic, { ...rolling(SUPRA.spec, 144, 44), x: 5.4 }, seed);
      for (let i = 0; i < 40 / STEP; i++) {
        const car = pursuit.suspect;
        // As in the game: the cruiser starts 44 m behind, then trails it.
        const back = i === 0 ? 44 : 80;
        const cop = { ...car, x: car.x - Math.sin(car.heading) * back, z: car.z + Math.cos(car.heading) * back };
        if (i % 3 === 0) traffic.others = [asTraffic(car)];
        traffic.step(cop, STEP, PATROL.spec);
        pursuit.step(cop, PATROL.spec, STEP, false);
      }
      if (pursuit.wreckage > 0.5) wrecked++;
    }
    // Eight minutes of chasing. Before it braked on stopping distance and slowed for occupied
    // junctions this was about 11 damaging hits, with half the suspects wrecked by traffic alone.
    expect(damaging).toBeLessThanOrEqual(7);
    expect(wrecked).toBeLessThanOrEqual(3);
  });
});
