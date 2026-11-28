import { describe, expect, it } from 'vitest';
import { CARS, carById } from '../src/car/catalog';
import { dashFigures } from '../src/car/dashScreen';

const readout = { speed: 87, unit: 'mph', gear: '3', revs: 0.5 };

describe('dash styles', () => {
  it('give every car a style', () => {
    for (const { spec, look } of CARS) expect(['race', 'gt', 'electric'], spec.id).toContain(look.dash);
  });

  it('show electric cars without engine speed', () => {
    const nevera = carById('nevera');
    expect(nevera.look.dash).toBe('electric');
    const figures = dashFigures('electric', readout, nevera.spec);
    expect(figures.big).toBe('87');
    expect(figures.labels.join(' ')).not.toMatch(/rpm/);
    expect(figures.gear).toBe('D');
  });

  it('keep reverse and neutral on an electric car', () => {
    const { spec } = carById('taycan');
    expect(dashFigures('electric', { ...readout, gear: 'R' }, spec).gear).toBe('R');
    expect(dashFigures('electric', { ...readout, gear: 'N' }, spec).gear).toBe('N');
  });

  it('put the gear first on a race dash and the speed first on a GT dash', () => {
    const { spec } = carById('gt3');
    expect(dashFigures('race', readout, spec).big).toBe('3');
    expect(dashFigures('gt', readout, spec).big).toBe('87');
    expect(dashFigures('gt', readout, spec).labels).toContain('rpm x1000');
  });
});
