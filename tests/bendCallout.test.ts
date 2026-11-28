import { describe, expect, it } from 'vitest';
import { calloutFor } from '../src/ui/bendCallout';
import { bendsBetween, warningDistance } from '../src/world/bends';

const bend = bendsBetween(0, 50_000).find((b) => b.grade === 'severe')!;

describe('bend callout', () => {
  it('appears from the warning distance and counts down', () => {
    const speed = 40;
    const from = warningDistance(speed, bend.mph);
    expect(calloutFor(bend.start - from - 5, speed, true, 'kmh')).toBeNull();
    const shown = calloutFor(bend.start - from + 5, speed, true, 'kmh')!;
    expect(shown).not.toBeNull();
    const nearer = calloutFor(bend.start - 120, speed, true, 'kmh')!;
    expect(nearer.distance).toBe('120 m');
    expect(shown.distance).not.toBe(nearer.distance);
  });

  it('names the first direction, the grade and the advisory in the chosen unit', () => {
    const view = calloutFor(bend.start - 200, 20, true, 'mph')!;
    expect(view.right).toBe(bend.entry > 0);
    expect(view.grade).toBe('Severe bends');
    expect(view.advisory).toBe(`${bend.mph} mph`);
    expect(view.distance).toBe('650 ft');
    expect(calloutFor(bend.start - 200, 20, true, 'kmh')!.advisory).toMatch(/^\d+ km\/h$/);
  });

  it('turns to the warning colour once braking at 8 m/s² is no longer enough', () => {
    const v = bend.mph * 0.44704;
    const speed = 50;
    const stopping = (speed * speed - v * v) / 16;
    expect(calloutFor(bend.start - stopping - 20, speed, true, 'mph')!.late).toBe(false);
    expect(calloutFor(bend.start - stopping + 20, speed, true, 'mph')!.late).toBe(true);
    expect(calloutFor(bend.start - 100, v - 1, true, 'mph')!.late).toBe(false);
  });

  it('stays hidden inside the bend and when driving the other way', () => {
    expect(calloutFor(bend.start + 10, 20, true, 'mph')).toBeNull();
    expect(calloutFor(bend.start - 100, 20, false, 'mph')).toBeNull();
  });
});
