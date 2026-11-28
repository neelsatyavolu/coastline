import { describe, expect, it } from 'vitest';
import { NO_CONTROLS } from '../src/car/physics';
import type { Feature } from '../src/game/feature';
import { createSimulation } from '../src/game/simulation';
import { toRoadCoords } from '../src/world/road';
import { GT3 } from '../src/car/catalog/gt3';

const settings = { spec: GT3.spec, assist: 'full', transmission: 'auto' } as const;

describe('a self-driving car that cannot move', () => {
  const blocked = (): { sim: ReturnType<typeof createSimulation>; resets: () => number } => {
    let resets = 0;
    const wall: Feature = { autopilotLimit: () => 0, reset: () => { resets++; } };
    return { sim: createSimulation(500, [wall]), resets: () => resets };
  };

  it('waits in its own lane, then is put back and tells the features', () => {
    const { sim, resets } = blocked();
    let recovered = 0;
    for (let i = 0; i < 60 * 20; i++) if (sim.advance(1 / 60, NO_CONTROLS, settings, true).recovered) recovered++;
    expect(recovered).toBe(0);
    for (let i = 0; i < 60 * 10; i++) if (sim.advance(1 / 60, NO_CONTROLS, settings, true).recovered) recovered++;
    expect(recovered).toBe(1);
    expect(resets()).toBe(1);
    expect(toRoadCoords(sim.view.x, sim.view.z).u).toBeCloseTo(1.9, 1);
  });

  it('is never moved while a person is driving', () => {
    const { sim, resets } = blocked();
    for (let i = 0; i < 60 * 40; i++) sim.advance(1 / 60, NO_CONTROLS, settings, false);
    expect(resets()).toBe(0);
  });
});
