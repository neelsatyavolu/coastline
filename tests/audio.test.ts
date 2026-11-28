import { describe, expect, it } from 'vitest';
import { echoFor } from '../src/audio/echo';
import { Soundscape, type SoundState } from '../src/audio/soundscape';

const RATE = 48_000;

const state = (patch: Partial<SoundState> = {}): SoundState => ({
  rpm: 3000, load: 0.8, speed: 0, slip: 0, offroad: 0, scrape: 0, rumble: 0, interior: 0, seaPan: 1, redline: 7500, ...patch,
});

function render(sound: Soundscape, seconds: number): Float32Array {
  const out = new Float32Array(Math.ceil((seconds * RATE) / 128) * 128);
  const right = new Float32Array(128);
  for (let at = 0; at < out.length; at += 128) sound.render(out.subarray(at, at + 128), right);
  return out;
}

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length);

/** Signal strength at one frequency (Goertzel). */
function strength(x: Float32Array, hertz: number): number {
  const coefficient = 2 * Math.cos((2 * Math.PI * hertz) / RATE);
  let a = 0;
  let b = 0;
  for (const v of x) [a, b] = [v + coefficient * a - b, a];
  return Math.sqrt(a * a + b * b - coefficient * a * b) / x.length;
}

function played(patch: Partial<SoundState>, seconds = 1.5): Float32Array {
  const sound = new Soundscape(RATE);
  sound.handle({ type: 'state', state: state(patch) });
  return render(sound, seconds).slice(RATE / 2);
}

describe('soundscape', () => {
  it('stays finite and within range across the whole rev range', () => {
    const sound = new Soundscape(RATE);
    for (let rpm = 900; rpm <= 7600; rpm += 335) {
      sound.handle({ type: 'state', state: state({ rpm, load: rpm % 670 < 335 ? 1 : 0, speed: rpm / 100, slip: 1, offroad: 1, scrape: 20 }) });
      sound.handle({ type: 'shift', direction: rpm % 2 ? 'up' : 'down' });
      sound.handle({ type: 'impact', strength: 20 });
      const out = render(sound, 0.15);
      expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    }
  });

  it('sounds the firing frequency of a V8, which rises with revs', () => {
    // Eight cylinders fire four times per revolution.
    const low = played({ rpm: 2400 });
    const high = played({ rpm: 4800 });
    expect(strength(low, 160)).toBeGreaterThan(strength(low, 133) * 2);
    expect(strength(high, 320)).toBeGreaterThan(strength(high, 277) * 2);
  });

  it('lets the pitch lead near the redline', () => {
    const top = played({ rpm: 7000, load: 1 });
    expect(strength(top, 7000 / 15)).toBeGreaterThan(strength(top, 105) * 3);
    expect(strength(top, 7000 / 15)).toBeGreaterThan(strength(top, 292));
  });

  it('carries the half-order burble of a cross-plane crank', () => {
    const idle = played({ rpm: 2400 });
    expect(strength(idle, 40)).toBeGreaterThan(strength(idle, 53) * 1.5);
  });

  it('is louder on throttle than off it', () => {
    expect(rms(played({ load: 1 }))).toBeGreaterThan(rms(played({ load: 0 })) * 1.25);
  });

  it('adds tyre squeal when sliding and wind with speed', () => {
    const base = { rpm: 1100, load: 0, speed: 30 };
    expect(strength(played({ ...base, slip: 1 }), 820)).toBeGreaterThan(strength(played(base), 820) * 1.5);
    expect(rms(played({ ...base, speed: 75 }))).toBeGreaterThan(rms(played({ ...base, speed: 2 })));
  });

  it('clacks through the gearbox on a shift, then settles', () => {
    const quiet = new Soundscape(RATE);
    const shifted = new Soundscape(RATE);
    for (const sound of [quiet, shifted]) {
      sound.handle({ type: 'state', state: state({ load: 0, rpm: 3000 }) });
      render(sound, 0.5);
    }
    shifted.handle({ type: 'shift', direction: 'down' });
    const before = strength(render(quiet, 0.03), 1850);
    expect(strength(render(shifted, 0.03), 1850)).toBeGreaterThan(before * 1.5);
  });

  it('is cheap enough to leave the audio thread idle most of the time', () => {
    const sound = new Soundscape(RATE);
    sound.handle({ type: 'state', state: state({ speed: 60, slip: 0.5 }) });
    const started = performance.now();
    render(sound, 4);
    expect(performance.now() - started).toBeLessThan(800);
  });
});

describe('roadside sounds', () => {
  const quiet = { rpm: 1100, load: 0, speed: 20 };

  it('drums on a rumble strip, louder on the side that touches it', () => {
    const sides = (rumble: number): [number, number] => {
      const sound = new Soundscape(RATE);
      sound.handle({ type: 'state', state: state({ ...quiet, rumble }) });
      const left = new Float32Array(RATE);
      const right = new Float32Array(RATE);
      for (let at = 0; at + 128 <= RATE; at += 128) sound.render(left.subarray(at, at + 128), right.subarray(at, at + 128));
      // The groove rate at 20 m/s over 0.32 m spacing.
      return [strength(left, 62.5), strength(right, 62.5)];
    };
    expect(sides(1)[1]).toBeGreaterThan(sides(0)[1] * 2);
    expect(sides(1)[1]).toBeGreaterThan(sides(1)[0] * 1.5);
  });

  it('calls like a gull every so often when stopped by the shore', () => {
    const sound = new Soundscape(RATE);
    sound.handle({ type: 'state', state: state({ rpm: 0, load: 0 }) });
    const out = render(sound, 24);
    const windows = Array.from({ length: 96 }, (_, i) => strength(out.subarray(i * RATE / 4, (i + 1) * RATE / 4), 1600));
    const sorted = [...windows].sort((a, b) => a - b);
    expect(sorted.at(-1)!).toBeGreaterThan(sorted[48]! * 4);
    expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
  });

  it('echoes sooner and louder beside a rock cut', () => {
    expect(echoFor(1, false).delay).toBeLessThan(echoFor(0, false).delay);
    expect(echoFor(1, false).level).toBeGreaterThan(echoFor(0, false).level * 2);
    expect(echoFor(0, true).delay).toBeGreaterThan(echoFor(0, false).delay);
  });
});
