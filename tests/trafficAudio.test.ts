import { describe, expect, it } from 'vitest';
import { Soundscape, type SoundState } from '../src/audio/soundscape';
import { TrafficAudio, type TrafficVoice } from '../src/audio/trafficDsp';
import { createTrafficSound, doppler, firingRate, type Listener } from '../src/traffic/sound';
import { createRandom, createVehicle } from '../src/traffic/sim/spawn';

const RATE = 48_000;
const voice = (patch: Partial<TrafficVoice> = {}): TrafficVoice => ({
  engine: 'four', rate: 100, load: 0.6, level: 0.7, pan: 0, tyres: 0.5, bright: 1, horn: 0, ...patch,
});

function render(audio: TrafficAudio, seconds: number): [Float32Array, Float32Array] {
  const blocks = Math.ceil((seconds * RATE) / 128);
  const left = new Float32Array(blocks * 128);
  const right = new Float32Array(blocks * 128);
  for (let at = 0; at < left.length; at += 128) audio.render(left.subarray(at, at + 128), right.subarray(at, at + 128), 1);
  return [left, right];
}
const rms = (x: Float32Array): number => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length);
function strength(x: Float32Array, hertz: number): number {
  const k = 2 * Math.cos((2 * Math.PI * hertz) / RATE);
  let a = 0;
  let b = 0;
  for (const v of x) [a, b] = [v + k * a - b, a];
  return Math.sqrt(a * a + b * b - k * a * b) / x.length;
}
const heard = (patch: Partial<TrafficVoice>): [Float32Array, Float32Array] => {
  const audio = new TrafficAudio(RATE);
  audio.set([voice(patch)]);
  const [l, r] = render(audio, 1.5);
  return [l.slice(RATE / 2), r.slice(RATE / 2)];
};

describe('traffic synthesiser', () => {
  it('is silent with nothing nearby', () => {
    const audio = new TrafficAudio(RATE);
    audio.set([null, null]);
    expect(rms(render(audio, 0.5)[0])).toBe(0);
  });

  it('sounds an engine at its firing rate', () => {
    const [out] = heard({ rate: 120, tyres: 0 });
    expect(strength(out, 120)).toBeGreaterThan(strength(out, 151) * 3);
  });

  it('places a vehicle to the side it is on and fades with distance', () => {
    const [left, right] = heard({ pan: -0.9 });
    expect(rms(left)).toBeGreaterThan(rms(right) * 3);
    expect(rms(heard({ level: 0.1 })[0])).toBeLessThan(rms(heard({ level: 0.7 })[0]) / 3);
  });

  it('adds a two-tone horn', () => {
    const [quiet] = heard({});
    const [loud] = heard({ horn: 420 });
    expect(strength(loud, 420)).toBeGreaterThan(strength(quiet, 420) * 4);
    expect(strength(loud, 420 * 1.26)).toBeGreaterThan(strength(quiet, 420 * 1.26) * 4);
  });

  it('lets a pass rush by and die away', () => {
    const audio = new TrafficAudio(RATE);
    audio.whoosh(1, 0.8);
    const [first, firstRight] = render(audio, 0.4);
    expect(rms(firstRight)).toBeGreaterThan(rms(first));
    render(audio, 1);
    expect(rms(render(audio, 0.3)[0])).toBe(0);
  });

  it('crunches on a collision, harder when faster', () => {
    const hit = (speed: number): number => {
      const audio = new TrafficAudio(RATE);
      audio.crash(speed);
      return rms(render(audio, 0.5)[0]);
    };
    expect(hit(20)).toBeGreaterThan(hit(3) * 1.5);
  });

  it('stays in range and cheap with every voice busy', () => {
    const sound = new Soundscape(RATE);
    const state: SoundState = { rpm: 6000, load: 1, speed: 60, slip: 0.5, offroad: 0, scrape: 0, rumble: 0, interior: 0, seaPan: 0, redline: 7500 };
    sound.handle({ type: 'state', state });
    sound.handle({ type: 'traffic', voices: Array.from({ length: 6 }, (_, i) => voice({ rate: 60 + i * 40, level: 1, horn: 400 })) });
    sound.handle({ type: 'whoosh', strength: 1, pan: 0 });
    sound.handle({ type: 'crash', speed: 30 });
    const left = new Float32Array(128);
    const right = new Float32Array(128);
    const started = performance.now();
    for (let i = 0; i < (RATE * 4) / 128; i++) {
      sound.render(left, right);
      expect(left.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    }
    expect(performance.now() - started).toBeLessThan(1600);
  });
});

describe('traffic sound direction', () => {
  const listener: Listener = { x: 0, z: 0, rightX: 1, rightZ: 0, vx: 0, vz: -30, interior: 0 };
  const rng = createRandom(1);

  it('shifts pitch up while closing and down while parting', () => {
    expect(doppler(30, -25)).toBeGreaterThan(1.1);
    expect(doppler(-30, 25)).toBeLessThan(0.9);
    expect(firingRate('four', 20)).toBeGreaterThan(firingRate('four', 0));
    expect(firingRate('diesel', 0)).toBeLessThan(firingRate('bike', 0));
  });

  it('voices only the nearest six and keeps each in its slot', () => {
    const sound = createTrafficSound(() => 0);
    const cars = Array.from({ length: 10 }, (_, i) => createVehicle(i + 1, -1, 10 + i * 12, rng, []));
    const player = { s: 0, u: 1.9, vs: 30, halfLength: 2.32, halfWidth: 1.02 };
    const first = sound.update(cars, listener, player, 0.03).voices;
    expect(first.filter(Boolean)).toHaveLength(6);
    const moved = sound.update(cars.map((c) => ({ ...c, s: c.s - 1 })), listener, player, 0.03).voices;
    moved.forEach((v, i) => expect(v?.engine).toBe(first[i]?.engine));
  });

  it('rushes and hoots when a car is passed very closely', () => {
    const sound = createTrafficSound(() => 0);
    const near = { ...createVehicle(1, -1, 2, rng, [], 0), u: -0.4, v: 25 };
    const player = { s: 0, u: 1.9, vs: 30, halfLength: 2.32, halfWidth: 1.02 };
    sound.update([near], listener, player, 0.03);
    const after = sound.update([{ ...near, s: -1 }], listener, player, 0.03);
    expect(after.whoosh?.strength).toBeGreaterThan(0.5);
    expect(after.voices.find(Boolean)?.horn).toBeGreaterThan(300);
  });
});
