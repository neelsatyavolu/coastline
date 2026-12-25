import { expect, it } from 'vitest';
import { spawn } from '../src/car/physics';
import type { Panel } from '../src/patrol/panel';
import { createChaseReadout, type ChaseView } from '../src/patrol/readout';

it('offers the way back to the road when wedged, and stops once it has been taken', () => {
  let shown = '';
  const readout = createChaseReadout({ show: ({ todo }: { todo: string }) => { shown = todo; } } as unknown as Panel);
  const wedged = { ...spawn(0), x: 40, throttle: 1 };
  const pursuit = { outcome: null, waiting: true, elapsed: 0, held: 0, wreckage: 0 };
  const shift = { number: 2, calls: Array(5).fill({ tip: '' }), points: 0, closed: null };
  const at = (car: typeof wedged) => readout.chase({
    pursuit, car, suspect: { ...spawn(0), x: 400 }, gap: 360, units: 'mph', dt: 0.5, name: 'Van', backup: null,
    shift, where: null, health: 1, siren: 'off', roadside: false, repair: false,
  } as unknown as ChaseView);
  for (let i = 0; i < 10; i++) at(wedged);
  expect(shown).toMatch(/^Stuck/);
  at({ ...wedged, x: 48 });
  expect(shown).not.toMatch(/^Stuck/);
});
