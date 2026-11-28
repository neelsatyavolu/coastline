import { describe, expect, it } from 'vitest';
import { SpaceReverb } from '../src/audio/dsp/reverb';
import { createGameGraph } from '../src/audio/mixer/gameGraph';
import { defaultAudioFrame, type AudioFrame } from '../src/audio/types';

const RATE = 48_000;

function makeFrame(patch: {
  rpm?: number;
  load?: number;
  speed?: number;
  slip?: number;
  offroad?: number;
  scrape?: number;
  rumble?: -1 | 0 | 1;
  walls?: number;
  bridge?: boolean;
  seaPan?: number;
  redline?: number;
} = {}): AudioFrame {
  const base = defaultAudioFrame();
  const speed = patch.speed ?? 0;
  return {
    ...base,
    engine: {
      ...base.engine,
      rpm: patch.rpm ?? 3000,
      load: patch.load ?? 0.8,
      speed,
      redline: patch.redline ?? 7500,
    },
    chassis: {
      ...base.chassis,
      speed,
      slip: patch.slip ?? 0,
      offroad: patch.offroad ?? 0,
      scrape: patch.scrape ?? 0,
      rumble: patch.rumble ?? 0,
    },
    env: {
      ...base.env,
      walls: patch.walls ?? 0,
      bridge: patch.bridge ?? false,
      seaPan: patch.seaPan ?? 1,
    },
  };
}

function render(graph: ReturnType<typeof createGameGraph>, seconds: number): [Float32Array, Float32Array] {
  const total = Math.ceil((seconds * RATE) / 128) * 128;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let at = 0; at < total; at += 128) {
    graph.render(left.subarray(at, at + 128), right.subarray(at, at + 128));
  }
  return [left, right];
}

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length);

/** Signal strength at one frequency (Goertzel). */
function strength(x: Float32Array, hertz: number): number {
  const coefficient = 2 * Math.cos((2 * Math.PI * hertz) / RATE);
  let a = 0;
  let b = 0;
  for (const v of x) [a, b] = [v + coefficient * a - b, a];
  return Math.sqrt(Math.max(0, a * a + b * b - coefficient * a * b)) / x.length;
}

function played(patch: Parameters<typeof makeFrame>[0], seconds = 1.5): Float32Array {
  const graph = createGameGraph(RATE);
  graph.setCar('gt3');
  graph.setFrame(makeFrame(patch));
  return render(graph, seconds)[0].slice(RATE / 2);
}

describe('soundscape (unified game graph)', () => {
  it('stays finite and within range across the whole rev range', () => {
    const graph = createGameGraph(RATE);
    graph.setCar('gt3');
    for (let rpm = 900; rpm <= 7600; rpm += 335) {
      graph.setFrame(makeFrame({ rpm, load: rpm % 670 < 335 ? 1 : 0, speed: rpm / 100, slip: 1, offroad: 1, scrape: 20 }));
      graph.handleEvent({ type: 'shift', direction: rpm % 2 ? 'up' : 'down', gear: 3 });
      graph.handleEvent({ type: 'barrierImpact', speed: 20, side: 1 });
      const [outL, outR] = render(graph, 0.15);
      expect(outL.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
      expect(outR.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    }
  });

  it('sounds the firing frequency of a V8, which rises with revs', () => {
    // Eight cylinders fire four times per revolution (GT3 cross-plane V8).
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
    // At 2400 RPM (40 rev/s, 160 Hz firing), cross-plane V8 carries half-firing (80 Hz) & 1.5x crank (60 Hz) burble.
    const burble = played({ rpm: 2400 });
    expect(strength(burble, 80)).toBeGreaterThan(strength(burble, 53) * 1.5);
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
    const quiet = createGameGraph(RATE);
    const shifted = createGameGraph(RATE);
    for (const graph of [quiet, shifted]) {
      graph.setCar('gt3');
      graph.setFrame(makeFrame({ load: 0, rpm: 3000 }));
      render(graph, 0.5);
    }
    shifted.handleEvent({ type: 'shift', direction: 'down', gear: 2 });
    const before = strength(render(quiet, 0.03)[0], 1850);
    expect(strength(render(shifted, 0.03)[0], 1850)).toBeGreaterThan(before * 1.5);
  });

  it('is cheap enough to leave the audio thread idle most of the time', () => {
    const graph = createGameGraph(RATE);
    graph.setCar('gt3');
    graph.setFrame(makeFrame({ speed: 60, slip: 0.5 }));
    const started = performance.now();
    render(graph, 4);
    expect(performance.now() - started).toBeLessThan(800);
  });
});

describe('roadside sounds', () => {
  const quiet = { rpm: 1100, load: 0, speed: 20 };

  it('drums on a rumble strip, louder on the side that touches it', () => {
    const sides = (rumble: -1 | 0 | 1): [number, number] => {
      const graph = createGameGraph(RATE);
      graph.setCar('gt3');
      graph.setFrame(makeFrame({ ...quiet, rumble }));
      const [left, right] = render(graph, 1.0);
      // Groove rate at 20 m/s over 0.32 m spacing is 62.5 Hz.
      return [strength(left, 62.5), strength(right, 62.5)];
    };
    expect(sides(1)[1]).toBeGreaterThan(sides(0)[1] * 2);
    expect(sides(1)[1]).toBeGreaterThan(sides(1)[0] * 1.5);
  });

  it('calls like a gull every so often when stopped by the shore', () => {
    const graph = createGameGraph(RATE);
    graph.setCar('gt3');
    graph.setFrame(makeFrame({ rpm: 0, load: 0, speed: 0 }));
    const [out] = render(graph, 24);
    const windows = Array.from({ length: 96 }, (_, i) => strength(out.subarray((i * RATE) / 4, ((i + 1) * RATE) / 4), 1600));
    const sorted = [...windows].sort((a, b) => a - b);
    expect(sorted.at(-1)!).toBeGreaterThan(sorted[48]! * 4);
    expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
  });

  it('adds stronger early reflection energy beside a rock cut and on a bridge than on the open coast', () => {
    const measureTail = (preset: 'open' | 'cutting' | 'bridge' | 'tunnel'): number => {
      const rev = new SpaceReverb(RATE);
      rev.setPreset(preset);
      const total = Math.ceil((0.45 * RATE) / 128) * 128;
      const inL = new Float32Array(total);
      const inR = new Float32Array(total);
      const outL = new Float32Array(total);
      const outR = new Float32Array(total);
      // Warm up preset crossfade, then fire a sharp impulse at t = 0.1 s
      const imp = Math.floor(0.1 * RATE);
      inL[imp] = 1;
      inR[imp] = 1;
      for (let at = 0; at < total; at += 128) {
        rev.processBlock(
          inL.subarray(at, at + 128),
          inR.subarray(at, at + 128),
          outL.subarray(at, at + 128),
          outR.subarray(at, at + 128),
          false,
        );
      }
      return rms(outL.subarray(imp + 64, imp + Math.floor(0.25 * RATE)));
    };
    expect(measureTail('cutting')).toBeGreaterThan(measureTail('open') * 2);
    expect(measureTail('bridge')).toBeGreaterThan(measureTail('open') * 1.5);
  });
});
