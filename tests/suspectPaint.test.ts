import { expect, it } from 'vitest';
import { OFFENDERS, suspectPaint } from '../src/patrol/calls';
import { VEHICLES } from '../src/traffic/specs';

it('never paints a suspect white, which burns out in the headlights and is lost in the traffic', () => {
  for (const { kind, id } of OFFENDERS) {
    if (kind === undefined) continue;
    const { paints } = VEHICLES[kind]!;
    const seen = new Set(Array.from({ length: 50 }, (_, roll) => suspectPaint(kind, roll)));
    expect(seen.size, id).toBeGreaterThan(2);
    for (const paint of seen) expect(Math.min(...paints[paint]!), id).toBeLessThan(0.5);
  }
});
