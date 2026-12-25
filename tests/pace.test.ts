import { describe, expect, it } from 'vitest';
import { createPacer } from '../src/render/pace';

/** Frames drawn, and the time they cover, over a second of a display's refreshes. */
function second(hz: number, fps: number) {
  const pacer = createPacer();
  let drawn = 0, covered = 0;
  for (let i = 0; i < hz; i++) {
    const dt = pacer.due(1 / hz, fps);
    if (dt === null) continue;
    drawn++;
    covered += dt;
  }
  return { drawn, covered };
}

describe('the frame pacer', () => {
  it('draws every refresh with no limit', () => {
    expect(second(120, Infinity).drawn).toBe(120);
  });

  it('draws every other refresh of a 120 Hz screen at 60, and every one of a 60 Hz screen', () => {
    expect(second(120, 60).drawn).toBe(60);
    expect(second(60, 60).drawn).toBe(60);
  });

  it('averages 60 on screens that 60 does not divide', () => {
    for (const hz of [75, 90, 100, 144, 165]) {
      const { drawn, covered } = second(hz, 60);
      expect(drawn).toBeGreaterThanOrEqual(59);
      expect(drawn).toBeLessThanOrEqual(61);
      expect(covered).toBeGreaterThan(0.97);
    }
  });

  it('loses no time: the frames drawn cover the ones left out', () => {
    expect(second(120, 60).covered).toBeCloseTo(1, 5);
  });

  it('does not hand a long wait on a paused screen to the first frame of play', () => {
    const pacer = createPacer();
    pacer.due(1 / 120, 5);
    for (let i = 0; i < 20; i++) pacer.due(1 / 120, 5);
    expect(pacer.due(1 / 120, Infinity)).toBeCloseTo(1 / 120, 6);
  });

  it('draws at once when something has changed', () => {
    const pacer = createPacer();
    expect(pacer.due(1 / 120, 5)).toBeNull();
    pacer.force();
    expect(pacer.due(1 / 120, 5)).not.toBeNull();
    expect(pacer.due(1 / 120, 5)).toBeNull();
  });
});
