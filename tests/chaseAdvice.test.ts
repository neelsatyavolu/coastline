import { expect, it } from 'vitest';
import { spawn } from '../src/car/physics';
import type { Panel } from '../src/patrol/panel';
import { PATIENCE } from '../src/patrol/pursuit';
import { createChaseReadout, type ChaseView } from '../src/patrol/readout';

it('offers the way back to the road when wedged, and stops once it has been taken', () => {
  let shown = '';
  const readout = createChaseReadout({ show: ({ todo }: { todo: string }) => { shown = todo; } } as unknown as Panel);
  const wedged = { ...spawn(0), x: 40, throttle: 1 };
  const pursuit = { outcome: null, waiting: true, waited: 0, elapsed: 0, held: 0, wreckage: 0 };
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

it('counts down the last seconds before a suspect sets off without being chased', () => {
  let shown = '';
  const readout = createChaseReadout({ show: ({ todo }: { todo: string }) => { shown = todo; } } as unknown as Panel);
  const at = (waited: number) => readout.chase({
    pursuit: { outcome: null, waiting: true, waited, elapsed: 0, held: 0, wreckage: 0 }, car: spawn(0), suspect: { ...spawn(0), x: 400 },
    gap: 400, units: 'mph', dt: 0.1, name: 'Van', backup: null, shift: { number: 2, calls: Array(5).fill({ tip: '' }), points: 0, closed: null },
    where: null, health: 1, siren: 'off', roadside: false, repair: false,
  } as unknown as ChaseView);
  at(10);
  expect(shown).toBe('Get there before they leave');
  at(PATIENCE - 12);
  expect(shown).toBe('They’ll leave in 12 s');
});

it('keeps the tip on how to stop them for a suspect within reach', () => {
  let shown = '';
  const readout = createChaseReadout({ show: ({ todo }: { todo: string }) => { shown = todo; } } as unknown as Panel);
  const shift = { number: 2, calls: Array(5).fill({ tip: '' }), call: { tip: 'Spin it' }, points: 0, closed: null };
  const at = (gap: number, elapsed = 1) => readout.chase({
    pursuit: { outcome: null, waiting: false, waited: 0, elapsed, held: 0, wreckage: 0 }, car: spawn(0), suspect: { ...spawn(0), x: gap, vf: 20 },
    gap, units: 'mph', dt: 0.1, name: 'Van', backup: null, shift, where: null, health: 1, siren: 'off', roadside: false, repair: false,
  } as unknown as ChaseView);
  at(900);
  expect(shown).toMatch(/^Catch up/);
  // However long it took to get there.
  at(60, 40);
  expect(shown).toBe('Spin it');
  for (let i = 0; i < 100; i++) at(60, 41 + i / 10);
  expect(shown).toBe('Close in');
});
