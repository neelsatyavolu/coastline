import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/ui/touch.css', () => ({}));

import { createTouch, thumbSteer } from '../src/ui/touch';

/** As much of an element as the controls use. */
class Fake extends EventTarget {
  dataset: Record<string, string> = {};
  held = new Set<string>();
  classList = { add: (c: string) => this.held.add(c), remove: (c: string) => this.held.delete(c) };
  style = { setProperty: () => undefined };
  setPointerCapture(): void {}
  send(type: string, pointerId: number, clientX = 0): void {
    this.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX }));
  }
}

function setUp() {
  const parts: Record<string, Fake> = {
    '[data-steer]': new Fake(), "[data-pedal='throttle']": new Fake(), "[data-pedal='brake']": new Fake(), "[data-pedal='handbrake']": new Fake(),
  };
  const spikes = new Fake();
  spikes.dataset.action = 'spikes';
  const root = Object.assign(new Fake(), { querySelector: (s: string) => parts[s] ?? null, querySelectorAll: () => [spikes] });
  const act = vi.fn();
  return { touch: createTouch(root as unknown as HTMLElement, act), act, spikes, slide: parts['[data-steer]']!, gas: parts["[data-pedal='throttle']"]!, brake: parts["[data-pedal='brake']"]! };
}

describe('driving by touch', () => {
  it('steers further the further the thumb slides, and holds straight near the middle', () => {
    expect(thumbSteer(0)).toBe(0);
    expect(thumbSteer(3)).toBe(0);
    expect(thumbSteer(30)).toBeGreaterThan(0);
    expect(thumbSteer(30)).toBeLessThan(0.4);
    expect(thumbSteer(200)).toBe(1);
    expect(thumbSteer(-200)).toBe(-1);
  });

  it('steers from wherever the thumb lands while the other holds the gas', () => {
    const { touch, slide, gas } = setUp();
    expect(touch.read()).toBeNull();
    slide.send('pointerdown', 1, 90);
    gas.send('pointerdown', 2);
    slide.send('pointermove', 1, 400);
    slide.send('pointermove', 9, -400);
    expect(touch.read()).toEqual({ steer: 1, throttle: 1, brake: 0, handbrake: false });
    slide.send('pointerup', 1);
    expect(touch.read()).toEqual({ steer: 0, throttle: 1, brake: 0, handbrake: false });
    gas.send('pointercancel', 2);
    expect(touch.read()).toBeNull();
  });

  it('keeps a pedal down when a second finger comes and goes', () => {
    const { touch, gas } = setUp();
    gas.send('pointerdown', 1);
    gas.send('pointerdown', 2);
    gas.send('pointerup', 2);
    expect(touch.read()?.throttle).toBe(1);
    gas.send('pointerup', 1);
    expect(touch.read()).toBeNull();
  });

  it('lets go when a menu opens, and presses the buttons as actions', () => {
    const { touch, act, spikes, brake } = setUp();
    brake.send('pointerdown', 4);
    expect(touch.read()?.brake).toBe(1);
    touch.release();
    expect(touch.read()).toBeNull();
    expect(brake.held.size).toBe(0);
    spikes.dispatchEvent(new Event('click'));
    expect(act).toHaveBeenCalledWith('spikes');
  });
});
