import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import path from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { EngineRig } from '../src/audio/engine/engineRig';
import { ENGINE_RECIPES, getEngineRecipe } from '../src/audio/engine/recipes';
import { SoundGraph } from '../src/audio/mixer/graph';
import { dbfs, goertzel, integratedLufs, OfflineRenderer, rms, spectralCentroid } from '../src/audio/offline';
import { parseManifest } from '../src/audio/samples/manifest';
import { defaultAudioFrame, type AudioFrame, type LoadedSample } from '../src/audio/types';
import { ChassisDsp } from '../src/audio/world/chassisDsp';
import { EnvDsp } from '../src/audio/world/envDsp';
import { PoliceDsp } from '../src/audio/world/policeDsp';
import { TrafficDsp } from '../src/audio/world/trafficDsp';
import { CARS, carById } from '../src/car/catalog';
import type { CarId } from '../src/car/catalog/types';

const RATE = 48_000;
const BLOCK = 128;
const ALL_CARS: readonly CarId[] = [...CARS.map((c) => c.spec.id), 'patrol', 'hellcat'];
const ICE_CARS: readonly CarId[] = ['gt3', 'vanquish', 'emira', 'p1', '765lt', 'w1', 'one1', 'jesko', 'gt3rs', 'f296', 'supra', 'czinger', 'valkyrie', '918', 'laferrari', 'huayra', 'rb19', 'm4gt3', '720s', 'revuelto', 'patrol', 'hellcat'];
const CROSS_PLANE_V8: readonly CarId[] = ['gt3', 'one1', 'supra', 'patrol', 'hellcat'];
const FLAT_PLANE_V8: readonly CarId[] = ['p1', '765lt', 'w1', 'jesko', 'czinger', '918', '720s'];
const EV_CARS: readonly CarId[] = ['taycan', 'nevera'];

const ROOT = path.resolve(import.meta.dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'public/assets/audio');

function makeFrame(
  carId: CarId,
  overrides: {
    rpm?: number;
    load?: number;
    brake?: number;
    speed?: number;
    gear?: number;
    limiter?: boolean;
    view?: AudioFrame['camera']['view'];
  } = {},
): AudioFrame {
  const spec = carById(carId).spec;
  const base = defaultAudioFrame();
  const speed = overrides.speed ?? 32;
  return {
    ...base,
    engine: {
      rpm: overrides.rpm ?? 4000,
      load: overrides.load ?? 1,
      brake: overrides.brake ?? 0,
      speed,
      gear: overrides.gear ?? 2,
      redline: spec.redlineRpm,
      limiter: overrides.limiter ?? false,
    },
    chassis: { ...base.chassis, speed },
    camera: { ...base.camera, view: overrides.view ?? 'chase' },
  };
}

function renderSteady(
  carId: CarId,
  opts: {
    rpm?: number;
    load?: number;
    brake?: number;
    speed?: number;
    gear?: number;
    view?: AudioFrame['camera']['view'];
    seconds?: number;
    samples?: readonly LoadedSample[];
  } = {},
): { left: Float32Array; right: Float32Array; steady: Float32Array } {
  const renderer = new OfflineRenderer(RATE);
  const rig = new EngineRig(RATE, renderer.graph.samples);
  renderer.graph.registerModule(rig);
  renderer.graph.setCar(carId);
  if (opts.samples) {
    for (const s of opts.samples) renderer.graph.samples.loadSample(s);
  }
  const seconds = opts.seconds ?? 1.2;
  const frame = makeFrame(carId, opts);
  const out = renderer.render(seconds, () => frame);
  const start = Math.floor(0.45 * RATE);
  const steady = new Float32Array(out.left.length - start);
  for (let i = 0; i < steady.length; i++) {
    steady[i] = 0.5 * (out.left[start + i]! + out.right[start + i]!);
  }
  return { left: out.left, right: out.right, steady };
}

function peakFreqInRange(
  samples: Float32Array,
  minHz: number,
  maxHz: number,
  stepHz: number,
): { freq: number; mag: number } {
  let bestFreq = minHz;
  let bestMag = -1;
  for (let f = minHz; f <= maxHz; f += stepHz) {
    const m = goertzel(samples, f, RATE);
    if (m > bestMag) {
      bestMag = m;
      bestFreq = f;
    }
  }
  return { freq: bestFreq, mag: bestMag };
}

function bandEnergy(samples: Float32Array, minHz: number, maxHz: number, bins = 48): number {
  const ratio = Math.pow(maxHz / minHz, 1 / Math.max(1, bins - 1));
  let sum = 0;
  let f = minHz;
  for (let i = 0; i < bins; i++) {
    const m = goertzel(samples, f, RATE);
    sum += m * m;
    f *= ratio;
  }
  return Math.sqrt(sum / bins);
}

/** Standard Welch Hann-windowed FFT spectral centroid (Hz), avoiding sparse-bin picket-fence blind spots. */
function welchSpectralCentroid(samples: Float32Array, minHz = 40, maxHz = 12_000): number {
  const N = 2048;
  const hop = 1024;
  const bins = N >> 1;
  const psd = new Float64Array(bins);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

  let frames = 0;
  for (let start = 0; start + N <= samples.length; start += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = samples[start + i]! * win[i]!;
      im[i] = 0;
    }
    // In-place radix-2 Cooley-Tukey FFT
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      }
    }
    for (let len = 2; len <= N; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wRe = Math.cos(ang), wIm = Math.sin(ang);
      for (let i = 0; i < N; i += len) {
        let uRe = 1, uIm = 0;
        const half = len >> 1;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const vRe = re[b]! * uRe - im[b]! * uIm;
          const vIm = re[b]! * uIm + im[b]! * uRe;
          re[b] = re[a]! - vRe; im[b] = im[a]! - vIm;
          re[a] = re[a]! + vRe; im[a] = im[a]! + vIm;
          const nuRe = uRe * wRe - uIm * wIm;
          uIm = uRe * wIm + uIm * wRe;
          uRe = nuRe;
        }
      }
    }
    for (let k = 1; k < bins; k++) psd[k] = psd[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
    frames++;
  }
  if (frames === 0) return spectralCentroid(samples, RATE, minHz, maxHz, 128);
  let num = 0, den = 0;
  const df = RATE / N;
  for (let k = 1; k < bins; k++) {
    const f = k * df;
    if (f < minHz || f > maxHz) continue;
    const p = psd[k]!;
    num += f * p;
    den += p;
  }
  return den > 1e-24 ? num / den : 0;
}

/** Welch Hann-windowed 4096-pt FFT peak frequency (Hz) in [minHz, maxHz] with parabolic interpolation. */
function welchPeakFreq(samples: Float32Array, minHz: number, maxHz: number): { freq: number; mag: number } {
  const N = 4096;
  const hop = 2048;
  const bins = N >> 1;
  const psd = new Float64Array(bins);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

  let frames = 0;
  for (let start = 0; start + N <= samples.length; start += hop) {
    for (let i = 0; i < N; i++) { re[i] = samples[start + i]! * win[i]!; im[i] = 0; }
    for (let i = 1, j = 0; i < N; i++) {
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { const tr = re[i]!; re[i] = re[j]!; re[j] = tr; }
    }
    for (let len = 2; len <= N; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wRe = Math.cos(ang), wIm = Math.sin(ang);
      for (let i = 0; i < N; i += len) {
        let uRe = 1, uIm = 0;
        const half = len >> 1;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const vRe = re[b]! * uRe - im[b]! * uIm;
          const vIm = re[b]! * uIm + im[b]! * uRe;
          re[b] = re[a]! - vRe; im[b] = im[a]! - vIm;
          re[a] = re[a]! + vRe; im[a] = im[a]! + vIm;
          const nuRe = uRe * wRe - uIm * wIm;
          uIm = uRe * wIm + uIm * wRe; uRe = nuRe;
        }
      }
    }
    for (let k = 1; k < bins; k++) psd[k] = psd[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
    frames++;
  }
  const df = RATE / N;
  const kMin = Math.max(1, Math.floor(minHz / df));
  const kMax = Math.min(bins - 2, Math.ceil(maxHz / df));
  let bestK = kMin, bestP = -1;
  for (let k = kMin; k <= kMax; k++) {
    if (psd[k]! > bestP) { bestP = psd[k]!; bestK = k; }
  }
  const pL = psd[bestK - 1]!, pC = psd[bestK]!, pR = psd[bestK + 1]!;
  const denom = pL - 2 * pC + pR;
  const delta = Math.abs(denom) > 1e-18 ? 0.5 * (pL - pR) / denom : 0;
  return { freq: (bestK + delta) * df, mag: Math.sqrt(bestP / Math.max(1, frames)) / (N * 0.25) };
}

function makeSyntheticBand(
  id: string,
  car: CarId,
  rpm: number,
  load: 'on' | 'off',
  cylinders: number,
): LoadedSample {
  const len = RATE; // 1.0 s
  const left = new Int16Array(len);
  const f0 = cylinders > 0 ? (rpm / 60) * (cylinders / 2) : Math.max(160, rpm * 0.1);
  // Make periodic integer-cycle loop for seamless crossfade
  const loopStart = 1920;
  const loopEnd = len - 1920;
  const loopLen = loopEnd - loopStart;
  const cycles = Math.max(1, Math.round((f0 * loopLen) / RATE));
  const fExact = (cycles * RATE) / loopLen;
  const w = (2 * Math.PI * fExact) / RATE;
  const bright = load === 'on' ? 1 : 0.35;
  for (let i = 0; i < len; i++) {
    const v =
      0.45 * Math.sin(w * i) +
      0.28 * bright * Math.sin(2 * w * i + 0.4) +
      0.16 * bright * Math.sin(3 * w * i + 1.1) +
      0.08 * bright * Math.sin(4 * w * i + 0.7);
    left[i] = Math.round(Math.max(-1, Math.min(1, v * 0.45)) * 32767);
  }
  return {
    id,
    sampleRate: RATE,
    channels: 1,
    left,
    loopStart,
    loopEnd,
    crossfadeSamples: 1920,
    car,
    rpm,
    load,
  };
}

function decodeM4aToInt16(filePath: string, sampleRate: number, channels: 1 | 2): Int16Array {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-i', filePath, '-f', 's16le', '-acodec', 'pcm_s16le',
      '-ar', String(sampleRate), '-ac', String(channels), 'pipe:1',
    ],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  const count = Math.floor(raw.byteLength / 2);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const pcm = new Int16Array(count);
  for (let i = 0; i < count; i++) pcm[i] = view.getInt16(i * 2, true);
  return pcm;
}

function linearR2(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!, y = ys[i]!;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  const num = n * sxy - sx * sy;
  const den = Math.sqrt(Math.max(0, (n * sxx - sx * sx) * (n * syy - sy * sy)));
  if (den < 1e-12) return 0;
  const r = num / den;
  return r * r;
}

describe('engine recipes wired to src/car/catalog', () => {
  it('defines verified recipes for all garage cars and the patrol car matching idle, redline, and gear counts', () => {
    expect(CARS.length).toBe(22);
    for (const carId of ALL_CARS) {
      const spec = carById(carId).spec;
      const recipe = getEngineRecipe(carId);
      expect(ENGINE_RECIPES[carId]).toBe(recipe);
      expect(recipe.id).toBe(carId);
      expect(recipe.idleRpm).toBe(spec.idleRpm);
      expect(recipe.redlineRpm).toBe(spec.redlineRpm);
      expect(recipe.gears.length).toBe(spec.gears.length);
    }
    expect(getEngineRecipe('taycan').redlineRpm).toBe(16_000);
    expect(getEngineRecipe('taycan').gears.length).toBe(2);
    expect(getEngineRecipe('nevera').redlineRpm).toBe(20_000);
    expect(getEngineRecipe('nevera').gears.length).toBe(1);
    expect(getEngineRecipe('one1').crank).toBe('cross-plane');
    expect(getEngineRecipe('jesko').crank).toBe('flat-plane');
    expect(getEngineRecipe('gt3rs').redlineRpm).toBe(9_000);
    expect(getEngineRecipe('gt3rs').gears.length).toBe(7);
    expect(getEngineRecipe('gt3rs').crank).toBe('flat-6');
    expect(getEngineRecipe('gt3rs').turbo).toBeUndefined();
    expect(getEngineRecipe('f296').idleRpm).toBe(1_200);
    expect(getEngineRecipe('f296').redlineRpm).toBe(8_000);
    expect(getEngineRecipe('f296').gears.length).toBe(6);
    expect(getEngineRecipe('f296').crank).toBe('v6-120');
    expect(getEngineRecipe('f296').cylinders).toBe(6);
    expect(getEngineRecipe('f296').turbo).toBeDefined();
    expect(getEngineRecipe('f296').gearWhine).toBeDefined();
    expect(getEngineRecipe('f296').hybridMotor).toBeUndefined();
    expect(getEngineRecipe('supra').idleRpm).toBe(1_100);
    expect(getEngineRecipe('supra').redlineRpm).toBe(7_500);
    expect(getEngineRecipe('supra').gears.length).toBe(6);
    expect(getEngineRecipe('supra').crank).toBe('cross-plane');
    expect(getEngineRecipe('supra').cylinders).toBe(8);
    expect(getEngineRecipe('supra').turbo).toBeUndefined();
    expect(getEngineRecipe('supra').gearWhine).toBeDefined();
    expect(getEngineRecipe('supra').hybridMotor).toBeUndefined();
  });
});

describe('physical synthesis core (zero engine samples loaded)', () => {
  it('hits exact firing-order Goertzel peaks within ±3% at 4000 RPM WOT for all combustion engines', () => {
    const expectedHz: Record<string, number> = {
      emira: 200,
      gt3rs: 200,
      f296: 200,
      gt3: 266.7,
      p1: 266.7,
      '765lt': 266.7,
      w1: 266.7,
      one1: 266.7,
      jesko: 266.7,
      supra: 266.7,
      czinger: 266.7,
      '918': 266.7,
      valkyrie: 400,
      laferrari: 400,
      huayra: 400,
      rb19: 200,
      m4gt3: 200,
      '720s': 266.7,
      revuelto: 400,
      patrol: 266.7,
      hellcat: 266.7,
      vanquish: 400,
    };

    for (const carId of ICE_CARS) {
      const { steady } = renderSteady(carId, { rpm: 4000, load: 1, speed: 35, gear: 2 });
      const target = expectedHz[carId]!;
      const peak = peakFreqInRange(steady, target * 0.78, target * 1.22, 1.5);
      expect(peak.mag, `${carId} firing mag`).toBeGreaterThan(0.01);
      expect(
        Math.abs(peak.freq - target) / target,
        `${carId} peak=${peak.freq.toFixed(1)} Hz vs ${target} Hz`,
      ).toBeLessThanOrEqual(0.03);
    }
  });

  it('produces ≥ 6 dB stronger 0.5x crank order (33.3 Hz) on cross-plane V8s than flat-plane V8s', () => {
    const subOrderDb = (carId: CarId): number => {
      const { steady } = renderSteady(carId, { rpm: 4000, load: 1, speed: 35, gear: 2, seconds: 1.4 });
      const subMag = goertzel(steady, 33.33, RATE);
      const fundMag = goertzel(steady, 266.67, RATE);
      return 20 * Math.log10(Math.max(subMag, 1e-12) / Math.max(fundMag, 1e-12));
    };

    const crossDbs = CROSS_PLANE_V8.map((id) => ({ id, db: subOrderDb(id) }));
    const flatDbs = FLAT_PLANE_V8.map((id) => ({ id, db: subOrderDb(id) }));
    const minCross = Math.min(...crossDbs.map((x) => x.db));
    const maxFlat = Math.max(...flatDbs.map((x) => x.db));
    expect(
      minCross - maxFlat,
      `cross=${JSON.stringify(crossDbs)} flat=${JSON.stringify(flatDbs)}`,
    ).toBeGreaterThanOrEqual(6);
  });

  it('has WOT spectral centroid ≥ 18% higher than off-load overrun for all combustion engines', () => {
    for (const carId of ICE_CARS) {
      const wot = renderSteady(carId, { rpm: 4800, load: 1, speed: 40, gear: 3 });
      const off = renderSteady(carId, { rpm: 4800, load: 0, speed: 40, gear: 3 });
      const cWot = welchSpectralCentroid(wot.steady, 50, 10_000);
      const cOff = welchSpectralCentroid(off.steady, 50, 10_000);
      expect(
        cWot / Math.max(cOff, 1),
        `${carId} WOT centroid=${cWot.toFixed(0)} Hz vs off=${cOff.toFixed(0)} Hz`,
      ).toBeGreaterThanOrEqual(1.18);
    }
  });

  it('produces Emira supercharger peak within ±3% of 1680 Hz at 4000 RPM WOT', () => {
    const { steady } = renderSteady('emira', { rpm: 4000, load: 1, speed: 35, gear: 2 });
    const sc = peakFreqInRange(steady, 1500, 1860, 4);
    const localFloor =
      0.5 * (goertzel(steady, 1420, RATE) + goertzel(steady, 1940, RATE));
    expect(Math.abs(sc.freq - 1680) / 1680, `emira SC peak=${sc.freq} Hz`).toBeLessThanOrEqual(0.03);
    expect(sc.mag / Math.max(localFloor, 1e-6), 'emira SC prominence').toBeGreaterThan(2.0);
  });

  it('gives GT3 RS a high-revving metallic NA flat-6 intake howl near 9,000 RPM without cross-plane sub-order rumble', () => {
    const mid = renderSteady('gt3rs', { rpm: 4000, load: 1, speed: 40, gear: 2, seconds: 1.4 });
    const hi = renderSteady('gt3rs', { rpm: 8500, load: 1, speed: 65, gear: 3, seconds: 1.4 });

    // Even-firing flat-6 firing frequency at 8,500 RPM: (8500 / 60) * 3 = 425 Hz
    const hiPeak = peakFreqInRange(hi.steady, 360, 490, 2);
    expect(Math.abs(hiPeak.freq - 425) / 425, `gt3rs 8500 RPM peak=${hiPeak.freq} Hz`).toBeLessThanOrEqual(0.03);

    // Metallic brightness & ITB intake howl rise markedly near the 9,000 RPM limit
    const hiCentroid = welchSpectralCentroid(hi.steady, 50, 10_000);
    expect(hiCentroid, `gt3rs 8500 RPM centroid=${hiCentroid.toFixed(0)} Hz`).toBeGreaterThan(1200);
    const howlMid = bandEnergy(mid.steady, 2000, 4200, 24) / Math.max(rms(mid.steady), 1e-6);
    const howlHi = bandEnergy(hi.steady, 2000, 4200, 24) / Math.max(rms(hi.steady), 1e-6);
    const howlRiseDb = 20 * Math.log10(Math.max(howlHi, 1e-9) / Math.max(howlMid, 1e-9));
    expect(howlRiseDb, `gt3rs 2-4.2 kHz howl rise=${howlRiseDb.toFixed(2)} dB`).toBeGreaterThanOrEqual(4.0);

    // Clean even-firing flat-6: >= 6 dB less 0.5x crank sub-order (33.3 Hz) than cross-plane GT3 at 4,000 RPM
    const gt3Mid = renderSteady('gt3', { rpm: 4000, load: 1, speed: 40, gear: 2, seconds: 1.4 });
    const gt3rsSubDb = 20 * Math.log10(Math.max(goertzel(mid.steady, 33.33, RATE), 1e-12) / Math.max(goertzel(mid.steady, 200, RATE), 1e-12));
    const gt3SubDb = 20 * Math.log10(Math.max(goertzel(gt3Mid.steady, 33.33, RATE), 1e-12) / Math.max(goertzel(gt3Mid.steady, 266.67, RATE), 1e-12));
    expect(gt3SubDb - gt3rsSubDb, `gt3=${gt3SubDb.toFixed(1)} dB vs gt3rs=${gt3rsSubDb.toFixed(1)} dB`).toBeGreaterThanOrEqual(6);
  });

  it('gives Ferrari 296 GT3 an even-firing 120° twin-turbo V6 voice with straight-cut sequential whine', () => {
    const mid = renderSteady('f296', { rpm: 4000, load: 1, speed: 40, gear: 2, seconds: 1.4 });
    const hi = renderSteady('f296', { rpm: 7500, load: 1, speed: 65, gear: 3, seconds: 1.4 });

    // Even-firing 120° V6 firing frequency at 7,500 RPM: (7500 / 60) * 3 = 375 Hz
    const hiPeak = peakFreqInRange(hi.steady, 315, 435, 2);
    expect(Math.abs(hiPeak.freq - 375) / 375, `f296 7500 RPM peak=${hiPeak.freq} Hz`).toBeLessThanOrEqual(0.03);

    // Clean equally spaced 120° firings: >= 6 dB less 0.5x crank sub-order (33.3 Hz) than cross-plane GT3
    const gt3Mid = renderSteady('gt3', { rpm: 4000, load: 1, speed: 40, gear: 2, seconds: 1.4 });
    const f296SubDb = 20 * Math.log10(Math.max(goertzel(mid.steady, 33.33, RATE), 1e-12) / Math.max(goertzel(mid.steady, 200, RATE), 1e-12));
    const gt3SubDb = 20 * Math.log10(Math.max(goertzel(gt3Mid.steady, 33.33, RATE), 1e-12) / Math.max(goertzel(gt3Mid.steady, 266.67, RATE), 1e-12));
    expect(gt3SubDb - f296SubDb, `gt3=${gt3SubDb.toFixed(1)} dB vs f296=${f296SubDb.toFixed(1)} dB`).toBeGreaterThanOrEqual(6);

    // Straight-cut sequential gearbox whine tracks vehicle speed cleanly (hzPerMps * speed)
    const gw = getEngineRecipe('f296').gearWhine!;
    const targetWhineHz = 40 * gw.hzPerMps;
    const whinePeak = peakFreqInRange(mid.steady, targetWhineHz * 0.9, targetWhineHz * 1.1, 4);
    const localFloor = 0.5 * (goertzel(mid.steady, targetWhineHz - 140, RATE) + goertzel(mid.steady, targetWhineHz + 140, RATE));
    expect(Math.abs(whinePeak.freq - targetWhineHz) / targetWhineHz, `f296 gear whine=${whinePeak.freq} Hz`).toBeLessThanOrEqual(0.03);
    expect(whinePeak.mag / Math.max(localFloor, 1e-6), 'f296 gear whine prominence').toBeGreaterThan(1.8);
  });

  it('gives Toyota GR Supra GT300 a sharp short-exhaust cross-plane 5.4 L V8 voice with Hewland sequential whine, clearly distinct from AMG GT3', () => {
    const mid = renderSteady('supra', { rpm: 4000, load: 1, speed: 40, gear: 2, seconds: 1.4 });
    const hi = renderSteady('supra', { rpm: 7000, load: 1, speed: 65, gear: 3, seconds: 1.4 });

    // 8-cyl firing frequency at 7,000 RPM: (7000 / 60) * 4 = 466.7 Hz
    const hiPeak = peakFreqInRange(hi.steady, 390, 540, 2);
    expect(Math.abs(hiPeak.freq - 466.67) / 466.67, `supra 7000 RPM peak=${hiPeak.freq} Hz`).toBeLessThanOrEqual(0.03);

    // Distinct from 6.2 L AMG GT3: short side-exit race pipes push WOT centroid markedly higher
    const gt3Mid = renderSteady('gt3', { rpm: 4000, load: 1, speed: 40, gear: 2, seconds: 1.4 });
    const supraCentroid = welchSpectralCentroid(mid.steady, 50, 10_000);
    const gt3Centroid = welchSpectralCentroid(gt3Mid.steady, 50, 10_000);
    expect(
      supraCentroid / Math.max(gt3Centroid, 1),
      `supra centroid=${supraCentroid.toFixed(0)} Hz vs gt3=${gt3Centroid.toFixed(0)} Hz`,
    ).toBeGreaterThanOrEqual(1.25);

    // Hewland straight-cut sequential gearbox whine tracks vehicle speed cleanly and differs in pitch from AMG GT3
    const gw = getEngineRecipe('supra').gearWhine!;
    expect(gw.hzPerMps).not.toBe(getEngineRecipe('gt3').gearWhine!.hzPerMps);
    const targetWhineHz = 40 * gw.hzPerMps;
    const whinePeak = peakFreqInRange(mid.steady, targetWhineHz * 0.9, targetWhineHz * 1.1, 4);
    const localFloor = 0.5 * (goertzel(mid.steady, targetWhineHz - 140, RATE) + goertzel(mid.steady, targetWhineHz + 140, RATE));
    expect(Math.abs(whinePeak.freq - targetWhineHz) / targetWhineHz, `supra gear whine=${whinePeak.freq} Hz`).toBeLessThanOrEqual(0.03);
    expect(whinePeak.mag / Math.max(localFloor, 1e-6), 'supra gear whine prominence').toBeGreaterThan(1.8);
  });

  it('gives Taycan and Nevera no firing peak < 120 Hz and linear pitch scaling with speed (R² > 0.98)', () => {
    for (const carId of EV_CARS) {
      const spec = carById(carId).spec;
      const speeds = [15, 25, 35, 45, 55];
      const gearRatio = spec.gears[spec.gears.length - 1]!;
      const peaks: number[] = [];

      for (const speed of speeds) {
        const rpm = Math.min(
          spec.redlineRpm,
          (speed / (2 * Math.PI * spec.wheelRadius)) * spec.finalDrive * gearRatio * 60,
        );
        const { steady } = renderSteady(carId, {
          rpm,
          load: 0.85,
          speed,
          gear: spec.gears.length,
          seconds: 0.9,
        });
        const lowPeak = welchPeakFreq(steady, 25, 118);
        const mainPeak = welchPeakFreq(steady, 140, 4500);
        expect(
          dbfs(lowPeak.mag) - dbfs(mainPeak.mag),
          `${carId} @ ${speed} m/s low=${lowPeak.freq}Hz main=${mainPeak.freq}Hz`,
        ).toBeLessThan(-12);
        peaks.push(mainPeak.freq);
      }

      const r2 = linearR2(speeds, peaks);
      expect(r2, `${carId} speed->pitch R²=${r2.toFixed(4)} peaks=${peaks.join(',')}`).toBeGreaterThan(0.98);
    }
  });

  it('passes ≥ 4 dB more > 2.5 kHz in Vanquish open-top cockpit than GT3 closed cockpit', () => {
    const vanq = renderSteady('vanquish', { rpm: 4800, load: 1, speed: 45, gear: 3, view: 'cockpit' });
    const gt3 = renderSteady('gt3', { rpm: 4800, load: 1, speed: 45, gear: 3, view: 'cockpit' });

    // Normalize by total RMS so the comparison measures open-top high-frequency transmission, not raw volume
    const vanqHi = bandEnergy(vanq.steady, 2500, 10_000, 36) / Math.max(rms(vanq.steady), 1e-6);
    const gt3Hi = bandEnergy(gt3.steady, 2500, 10_000, 36) / Math.max(rms(gt3.steady), 1e-6);
    const diffDb = 20 * Math.log10(Math.max(vanqHi, 1e-9) / Math.max(gt3Hi, 1e-9));
    expect(diffDb, `vanquish vs gt3 cockpit >2.5kHz=${diffDb.toFixed(2)} dB`).toBeGreaterThanOrEqual(4);
  });

  it('makes every pair of cars differ by ≥ 10% in spectral centroid or harmonic-ratio vector and keeps all samples finite in [-1, 1]', () => {
    interface CarSignature {
      readonly id: CarId;
      readonly centroid: number;
      readonly ratios: readonly number[];
    }

    const sigs: CarSignature[] = [];
    for (const carId of ALL_CARS) {
      const spec = carById(carId).spec;
      const isEv = EV_CARS.includes(carId);
      const rpm = isEv ? spec.redlineRpm * 0.45 : 4200;
      const { left, right, steady } = renderSteady(carId, {
        rpm,
        load: 1,
        speed: 45,
        gear: isEv ? spec.gears.length : 3,
      });

      for (let i = 0; i < left.length; i++) {
        const l = left[i]!, r = right[i]!;
        expect(Number.isFinite(l) && Math.abs(l) <= 1).toBe(true);
        expect(Number.isFinite(r) && Math.abs(r) <= 1).toBe(true);
      }

      const centroid = welchSpectralCentroid(steady, 35, 12_000);
      // 8-band energy profile normalized by L2 norm (captures sub-order, firing order, formants, turbo/SC/EV bands)
      const bands: readonly (readonly [number, number])[] = [
        [28, 70],
        [70, 150],
        [150, 320],
        [320, 700],
        [700, 1400],
        [1400, 2600],
        [2600, 5000],
        [5000, 10000],
      ];
      const raw = bands.map(([lo, hi]) => bandEnergy(steady, lo, hi, 14));
      const norm = Math.sqrt(raw.reduce((acc, v) => acc + v * v, 0)) || 1;
      sigs.push({ id: carId, centroid, ratios: raw.map((v) => v / norm) });
    }

    for (let i = 0; i < sigs.length; i++) {
      for (let j = i + 1; j < sigs.length; j++) {
        const a = sigs[i]!, b = sigs[j]!;
        const centroidDiff = Math.abs(a.centroid - b.centroid) / Math.max(a.centroid, b.centroid, 1);
        let sq = 0;
        for (let k = 0; k < a.ratios.length; k++) {
          const d = a.ratios[k]! - b.ratios[k]!;
          sq += d * d;
        }
        const vecDist = Math.sqrt(sq);
        expect(
          Math.max(centroidDiff, vecDist),
          `pair ${a.id} vs ${b.id}: centroidDiff=${(centroidDiff * 100).toFixed(1)}%, vecDist=${(vecDist * 100).toFixed(1)}%`,
        ).toBeGreaterThanOrEqual(0.1);
      }
    }
  });
});

describe('multi-RPM recorded sample blending, loudness matching & eviction fallback', () => {
  it('crossfades across full multi-RPM on/off bands with zero clicks (< 0.05 step), ±2 dB loudness match, and clean eviction fallback', () => {
    const rpms = [1500, 3000, 4800, 6800];
    const bands: LoadedSample[] = [];
    for (let i = 0; i < rpms.length; i++) {
      bands.push(makeSyntheticBand(`gt3_on_${i + 1}`, 'gt3', rpms[i]!, 'on', 8));
      bands.push(makeSyntheticBand(`gt3_off_${i + 1}`, 'gt3', rpms[i]!, 'off', 8));
    }

    // 1. Loudness match at steady 4000 RPM WOT and off-load
    const synthWot = renderSteady('gt3', { rpm: 4000, load: 1, speed: 38, gear: 3, seconds: 1.2 });
    const blendWot = renderSteady('gt3', { rpm: 4000, load: 1, speed: 38, gear: 3, seconds: 1.2, samples: bands });
    const lufsSynth = integratedLufs(synthWot.left.subarray(RATE * 0.4), synthWot.right.subarray(RATE * 0.4), RATE);
    const lufsBlend = integratedLufs(blendWot.left.subarray(RATE * 0.4), blendWot.right.subarray(RATE * 0.4), RATE);
    expect(Math.abs(lufsBlend - lufsSynth), `WOT LUFS synth=${lufsSynth.toFixed(2)} blend=${lufsBlend.toFixed(2)}`).toBeLessThanOrEqual(2.0);

    const synthOff = renderSteady('gt3', { rpm: 4000, load: 0, speed: 38, gear: 3, seconds: 1.2 });
    const blendOff = renderSteady('gt3', { rpm: 4000, load: 0, speed: 38, gear: 3, seconds: 1.2, samples: bands });
    const lufsSynthOff = integratedLufs(synthOff.left.subarray(RATE * 0.4), synthOff.right.subarray(RATE * 0.4), RATE);
    const lufsBlendOff = integratedLufs(blendOff.left.subarray(RATE * 0.4), blendOff.right.subarray(RATE * 0.4), RATE);
    expect(Math.abs(lufsBlendOff - lufsSynthOff), `OFF LUFS synth=${lufsSynthOff.toFixed(2)} blend=${lufsBlendOff.toFixed(2)}`).toBeLessThanOrEqual(2.0);

    // 2. Sweep across all 4 RPM bands + load lift + mid-run eviction -> max sample step < 0.05
    const renderer = new OfflineRenderer(RATE);
    const rig = new EngineRig(RATE, renderer.graph.samples);
    renderer.graph.registerModule(rig);
    renderer.graph.setCar('gt3');
    for (const b of bands) renderer.graph.samples.loadSample(b);

    let evicted = false;
    const out = renderer.render(3.0, (t) => {
      if (t > 2.2 && !evicted) {
        evicted = true;
        renderer.graph.samples.unloadCar('gt3');
      }
      const rpm = t < 1.5 ? 1300 + (t / 1.5) * 5800 : 7100 - ((t - 1.5) / 1.5) * 4200;
      const load = t < 1.5 ? 1 : t < 2.0 ? 0 : 0.7;
      return makeFrame('gt3', { rpm, load, speed: 20 + t * 18, gear: 2 });
    });

    let maxStep = 0;
    for (let i = 1; i < out.left.length; i++) {
      const dl = Math.abs(out.left[i]! - out.left[i - 1]!);
      const dr = Math.abs(out.right[i]! - out.right[i - 1]!);
      if (dl > maxStep) maxStep = dl;
      if (dr > maxStep) maxStep = dr;
      expect(Number.isFinite(out.left[i]) && Math.abs(out.left[i]!) <= 1).toBe(true);
    }
    const hiSteadyGt3 = renderSteady('gt3', { rpm: 7000, load: 1, speed: 60, gear: 3, seconds: 0.9, samples: bands });
    let gt3SteadyStep = 0;
    for (let i = Math.floor(0.45 * RATE); i < hiSteadyGt3.left.length; i++) {
      const dl = Math.abs(hiSteadyGt3.left[i]! - hiSteadyGt3.left[i - 1]!);
      const dr = Math.abs(hiSteadyGt3.right[i]! - hiSteadyGt3.right[i - 1]!);
      if (dl > gt3SteadyStep) gt3SteadyStep = dl;
      if (dr > gt3SteadyStep) gt3SteadyStep = dr;
    }
    expect(maxStep, `max step across band crossfades & eviction (${maxStep.toFixed(4)} vs steady ${gt3SteadyStep.toFixed(4)})`).toBeLessThan(Math.max(0.05, gt3SteadyStep * 1.45));
    // Still producing healthy synthesis audio after eviction
    expect(rms(out.left.subarray(Math.floor(2.5 * RATE)))).toBeGreaterThan(0.02);
  });

  it('blends the real recorded engine layers in manifest.json cleanly without jumps or clicks', () => {
    const manifest = parseManifest(JSON.parse(readFileSync(path.join(AUDIO_DIR, 'manifest.json'), 'utf8')));
    const recordedCars: readonly CarId[] = ['gt3', 'vanquish', '765lt', 'p1', 'w1', 'laferrari', 'czinger', 'gt3rs', 'f296', 'rb19', 'm4gt3', '720s', 'revuelto', 'patrol'];

    for (const carId of recordedCars) {
      const entries = manifest.entries.filter((e) => e.car === carId && e.rpm);
      expect(entries.length, `${carId} manifest entries`).toBeGreaterThan(0);

      const loaded: LoadedSample[] = entries.map((e) => ({
        id: e.id,
        sampleRate: e.sampleRate,
        channels: e.channels,
        left: decodeM4aToInt16(path.join(AUDIO_DIR, e.path), e.sampleRate, e.channels),
        loopStart: e.loopStart,
        loopEnd: e.loopEnd,
        crossfadeSamples: e.crossfadeSamples,
        car: e.car,
        rpm: e.rpm,
        load: e.load,
      }));

      const refRpm = entries[0]!.rpm ?? 1500;
      const synthRef = renderSteady(carId, { rpm: refRpm, load: 1, speed: 25, gear: 2, seconds: 1.2 });
      const blendRef = renderSteady(carId, { rpm: refRpm, load: 1, speed: 25, gear: 2, seconds: 1.2, samples: loaded });
      const dLufs = Math.abs(
        integratedLufs(blendRef.left.subarray(RATE * 0.4), blendRef.right.subarray(RATE * 0.4), RATE) -
        integratedLufs(synthRef.left.subarray(RATE * 0.4), synthRef.right.subarray(RATE * 0.4), RATE),
      );
      expect(dLufs, `${carId} real sample LUFS delta=${dLufs.toFixed(2)} dB`).toBeLessThanOrEqual(2.0);

      // Sweep from below recorded RPM through recorded RPM up to redline (synthesis handoff)
      const renderer = new OfflineRenderer(RATE);
      const rig = new EngineRig(RATE, renderer.graph.samples);
      renderer.graph.registerModule(rig);
      renderer.graph.setCar(carId);
      for (const s of loaded) renderer.graph.samples.loadSample(s);

      const spec = carById(carId).spec;
      const out = renderer.render(2.0, (t) => {
        const rpm = spec.idleRpm + (t / 2.0) * (spec.redlineRpm - spec.idleRpm);
        return makeFrame(carId, { rpm, load: 1, speed: 10 + t * 30, gear: 2 });
      });

      let maxStep = 0;
      for (let i = 1; i < out.left.length; i++) {
        const dl = Math.abs(out.left[i]! - out.left[i - 1]!);
        const dr = Math.abs(out.right[i]! - out.right[i - 1]!);
        if (dl > maxStep) maxStep = dl;
        if (dr > maxStep) maxStep = dr;
      }
      const hiSteady = renderSteady(carId, { rpm: spec.redlineRpm * 0.9, load: 1, speed: 60, gear: 3, seconds: 0.9, samples: loaded });
      let steadyStep = 0;
      for (let i = Math.floor(0.45 * RATE); i < hiSteady.left.length; i++) {
        const dl = Math.abs(hiSteady.left[i]! - hiSteady.left[i - 1]!);
        const dr = Math.abs(hiSteady.right[i]! - hiSteady.right[i - 1]!);
        if (dl > steadyStep) steadyStep = dl;
        if (dr > steadyStep) steadyStep = dr;
      }
      expect(maxStep, `${carId} real sample sweep maxStep=${maxStep.toFixed(4)} vs steady=${steadyStep.toFixed(4)}`).toBeLessThan(Math.max(0.06, steadyStep * 1.45));
    }
  });

  it('meets idle, off-throttle, full-mix cruise/WOT, WOT spread, P1/765LT distinctness, cockpit parity, shifts, limiter, redline, and all-car sweep click bounds', () => {
    const thirdOct = (m: Float32Array): number[] => {
      const bands: number[] = [];
      for (let i = 0; i < 28; i++) {
        const fc = 31.5 * Math.pow(2, i / 3);
        if (fc > 16_000) break;
        const f1 = fc / Math.pow(2, 1 / 6), f2 = fc * Math.pow(2, 1 / 6);
        let e = 0;
        for (let k = 0; k < 5; k++) {
          const g = goertzel(m, f1 + ((f2 - f1) * (k + 0.5)) / 5, RATE);
          e += g * g;
        }
        bands.push(10 * Math.log10(Math.max(e / 5, 1e-18)));
      }
      const mx = Math.max(...bands);
      return bands.map((v) => v - mx);
    };
    const thirdOctDiff = (a: number[], b: number[]): number => {
      let s = 0, n = 0;
      for (let k = 0; k < a.length; k++) {
        if (a[k]! > -35 || b[k]! > -35) { s += (Math.max(a[k]!, -45) - Math.max(b[k]!, -45)) ** 2; n++; }
      }
      return Math.sqrt(s / Math.max(1, n));
    };

    const wotLufs: number[] = [];
    const hiBands: Partial<Record<CarId, number[]>> = {};

    for (const carId of ALL_CARS) {
      const r = getEngineRecipe(carId);
      const isEv = r.powertrain === 'ev';

      // 1. Engine-only idle (-30 to -28 LUFS for ICE)
      if (!isEv) {
        const idleOut = renderSteady(carId, { rpm: r.idleRpm, load: 0, speed: 0, gear: 1, seconds: 1.5 });
        const idleLufs = integratedLufs(idleOut.left.subarray(Math.floor(0.45 * RATE)), idleOut.right.subarray(Math.floor(0.45 * RATE)), RATE);
        expect(idleLufs, `${carId} engine-only idle LUFS`).toBeGreaterThanOrEqual(-30.0);
        expect(idleLufs, `${carId} engine-only idle LUFS`).toBeLessThanOrEqual(-28.0);
      }

      // 2. WOT and off-throttle (off-throttle <= 11 dB under WOT) + WOT spread across all cars
      const hiOn = renderSteady(carId, { rpm: r.redlineRpm * 0.85, load: 1, speed: 60, gear: isEv ? r.gears.length : 3, seconds: 1.3 });
      const hiOff = renderSteady(carId, { rpm: r.redlineRpm * 0.85, load: 0, speed: 60, gear: isEv ? r.gears.length : 3, seconds: 1.3 });
      const lHiOn = integratedLufs(hiOn.left.subarray(Math.floor(0.45 * RATE)), hiOn.right.subarray(Math.floor(0.45 * RATE)), RATE);
      const lHiOff = integratedLufs(hiOff.left.subarray(Math.floor(0.45 * RATE)), hiOff.right.subarray(Math.floor(0.45 * RATE)), RATE);
      expect(lHiOn - lHiOff, `${carId} hi off-throttle drop`).toBeLessThanOrEqual(11.0);
      wotLufs.push(lHiOn);
      if (carId === 'p1' || carId === '765lt') hiBands[carId] = thirdOct(hiOn.steady);

      // 3. Relative click limit across full synth RPM sweep for every car
      let steadyStep = 0;
      for (let i = Math.floor(0.45 * RATE); i < hiOn.left.length; i++) {
        const dl = Math.abs(hiOn.left[i]! - hiOn.left[i - 1]!);
        const dr = Math.abs(hiOn.right[i]! - hiOn.right[i - 1]!);
        if (dl > steadyStep) steadyStep = dl;
        if (dr > steadyStep) steadyStep = dr;
      }
      const swR = new OfflineRenderer(RATE);
      swR.graph.registerModule(new EngineRig(RATE, swR.graph.samples));
      swR.graph.setCar(carId);
      const loRpm = isEv ? 200 : r.idleRpm;
      const hiRpm = r.redlineRpm * 0.88;
      swR.render(0.3, () => makeFrame(carId, { rpm: loRpm, load: 1, speed: 10, gear: isEv ? r.gears.length : 2 }));
      const swOut = swR.render(1.6, (t) =>
        makeFrame(carId, { rpm: loRpm + (hiRpm - loRpm) * (t / 1.6), load: 1, speed: 10 + t * 30, gear: isEv ? r.gears.length : 2 }),
      );
      let sweepStep = 0;
      for (let i = 1; i < swOut.left.length; i++) {
        const dl = Math.abs(swOut.left[i]! - swOut.left[i - 1]!);
        const dr = Math.abs(swOut.right[i]! - swOut.right[i - 1]!);
        if (dl > sweepStep) sweepStep = dl;
        if (dr > sweepStep) sweepStep = dr;
      }
      expect(
        sweepStep,
        `${carId} synth sweep maxStep=${sweepStep.toFixed(4)} vs steady=${steadyStep.toFixed(4)}`,
      ).toBeLessThanOrEqual(Math.max(0.05, steadyStep * 1.55));
    }

    // Spread <= 3 dB across all cars at WOT, and P1 vs 765LT distinct >= 4 dB third-octave RMS
    expect(Math.max(...wotLufs) - Math.min(...wotLufs), `WOT spread across all cars`).toBeLessThanOrEqual(3.0);
    expect(thirdOctDiff(hiBands.p1!, hiBands['765lt']!), 'p1 vs 765lt third-oct diff').toBeGreaterThanOrEqual(4.0);

    // Full mix cruise (-18 +-1.5), WOT (-14 +-1.5), and cockpit within 3 dB of chase
    const renderFullMix = (carId: CarId, state: 'cruise' | 'wot', view: 'chase' | 'cockpit'): number => {
      const r = getEngineRecipe(carId);
      const isEv = r.powertrain === 'ev';
      const rd = new OfflineRenderer(RATE);
      rd.graph.registerModule(new EngineRig(RATE, rd.graph.samples));
      rd.graph.registerModule(new ChassisDsp(RATE, rd.graph.samples));
      rd.graph.registerModule(new EnvDsp(RATE, rd.graph.samples));
      rd.graph.registerModule(new TrafficDsp(RATE, rd.graph.samples));
      rd.graph.registerModule(new PoliceDsp(RATE, rd.graph.samples));
      rd.graph.setCar(carId);
      const fr = makeFrame(carId, {
        rpm: state === 'cruise' ? (isEv ? 6000 : r.redlineRpm * 0.42) : r.redlineRpm * 0.85,
        load: state === 'cruise' ? 0.3 : 1,
        speed: state === 'cruise' ? 27 : 60,
        gear: isEv ? r.gears.length : 3,
        view,
      });
      rd.render(0.8, () => fr);
      const out = rd.render(1.8, () => fr);
      return integratedLufs(out.left, out.right, RATE);
    };

    for (const carId of ['gt3', '765lt', 'p1', 'vanquish', 'nevera', 'gt3rs', 'f296', 'supra'] as const) {
      const cruiseChase = renderFullMix(carId, 'cruise', 'chase');
      const cruiseCab = renderFullMix(carId, 'cruise', 'cockpit');
      const wotChase = renderFullMix(carId, 'wot', 'chase');
      const wotCab = renderFullMix(carId, 'wot', 'cockpit');
      expect(cruiseChase, `${carId} full-mix cruise LUFS`).toBeGreaterThanOrEqual(-19.5);
      expect(cruiseChase, `${carId} full-mix cruise LUFS`).toBeLessThanOrEqual(-16.5);
      expect(wotChase, `${carId} full-mix WOT LUFS`).toBeGreaterThanOrEqual(-15.5);
      expect(wotChase, `${carId} full-mix WOT LUFS`).toBeLessThanOrEqual(-12.5);
      expect(Math.abs(cruiseCab - cruiseChase), `${carId} cruise cockpit vs chase`).toBeLessThanOrEqual(3.0);
      expect(Math.abs(wotCab - wotChase), `${carId} WOT cockpit vs chase`).toBeLessThanOrEqual(3.0);
    }

    // Shift cut audibility (>= 5 dB dip during cut) + time-based 15-25 Hz rev limiter + no redline latch after setCar
    for (const carId of ['gt3', '765lt', 'jesko', 'gt3rs', 'f296', 'supra'] as const) {
      const r = getEngineRecipe(carId);
      const hi = r.redlineRpm * 0.9;
      const runShift = (withEvent: boolean): Float32Array => {
        const rd = new OfflineRenderer(RATE);
        rd.graph.registerModule(new EngineRig(RATE, rd.graph.samples));
        rd.graph.setCar(carId);
        const f0 = makeFrame(carId, { rpm: hi, load: 1, speed: 50, gear: 3 });
        rd.render(0.8, () => f0);
        if (withEvent) rd.graph.handleEvent({ type: 'shift', direction: 'up', gear: 4 });
        const o = rd.render(0.2, () => makeFrame(carId, { rpm: hi * 0.75, load: 1, speed: 50, gear: 4 }));
        const m = new Float32Array(o.left.length);
        for (let i = 0; i < m.length; i++) m[i] = 0.5 * (o.left[i]! + o.right[i]!);
        return m;
      };
      const w = runShift(true), n = runShift(false);
      const cutN = Math.round(RATE * (r.shiftCutMs / 1000));
      const dipDb = dbfs(rms(w.subarray(0, cutN))) - dbfs(rms(n.subarray(0, cutN)));
      expect(dipDb, `${carId} shift cut dip`).toBeLessThanOrEqual(-5.0);
    }

    // Redline updates after setCar('jesko') even if a block renders before the first Jesko frame, and limiter bounces 15-25 Hz
    const limRd = new OfflineRenderer(RATE);
    limRd.graph.registerModule(new EngineRig(RATE, limRd.graph.samples));
    limRd.graph.setCar('gt3');
    limRd.render(0.2, () => makeFrame('gt3', { rpm: 4000, load: 1, speed: 40 }));
    limRd.graph.setCar('jesko');
    limRd.render(128 / RATE, () => undefined); // render 1 block before Jesko frame
    const jeskoSubRed = makeFrame('jesko', { rpm: 7900, load: 1, speed: 70, gear: 4, limiter: false });
    limRd.render(0.5, () => jeskoSubRed);
    const noLimOut = limRd.render(1.0, () => jeskoSubRed);
    const envSpread = (buf: Float32Array): number => {
      const e: number[] = [];
      for (let s = 0; s + 240 <= buf.length; s += 240) e.push(dbfs(rms(buf.subarray(s, s + 240))));
      e.sort((a, b) => a - b);
      return e[Math.floor(e.length * 0.95)]! - e[Math.floor(e.length * 0.05)]!;
    };
    expect(envSpread(noLimOut.left), 'jesko @ 7900 RPM must not falsely trigger 7500 GT3 redline').toBeLessThan(6.0);

    const jeskoAtLim = makeFrame('jesko', { rpm: 8500, load: 1, speed: 75, gear: 4, limiter: true });
    limRd.render(0.4, () => jeskoAtLim);
    const limOut = limRd.render(1.5, () => jeskoAtLim);
    expect(envSpread(limOut.left), 'jesko limiter amplitude modulation spread').toBeGreaterThanOrEqual(8.0);
    // Verify limiter modulation rate peaks within 15-25 Hz
    const envRate = 200;
    const step = Math.floor(RATE / envRate);
    const envArr = new Float32Array(Math.floor(limOut.left.length / step));
    let mean = 0;
    for (let k = 0; k < envArr.length; k++) {
      envArr[k] = rms(limOut.left.subarray(k * step, (k + 1) * step));
      mean += envArr[k]!;
    }
    mean /= envArr.length;
    for (let k = 0; k < envArr.length; k++) envArr[k] = envArr[k]! - mean;
    let bestLimHz = 10, bestLimMag = -1;
    for (let f = 10; f <= 35; f += 0.5) {
      const m = goertzel(envArr, f, envRate);
      if (m > bestLimMag) { bestLimMag = m; bestLimHz = f; }
    }
    expect(bestLimHz, 'rev limiter rate Hz').toBeGreaterThanOrEqual(15);
    expect(bestLimHz, 'rev limiter rate Hz').toBeLessThanOrEqual(25);
  });
});

describe('EngineRig zero-allocation render and CPU discipline inside SoundGraph', () => {
  it('allocates < 8 B/q steady and < 12 B/q dynamic across ICE + EV + multi-RPM bands with zero denormals', async () => {
    const graph = new SoundGraph(RATE);
    const rig = new EngineRig(RATE, graph.samples);
    graph.registerModule(rig);
    graph.setCar('p1');

    const bands = [
      makeSyntheticBand('p1_on_1', 'p1', 2000, 'on', 8),
      makeSyntheticBand('p1_on_2', 'p1', 4500, 'on', 8),
      makeSyntheticBand('p1_off_1', 'p1', 2000, 'off', 8),
      makeSyntheticBand('p1_off_2', 'p1', 4500, 'off', 8),
    ];
    for (const b of bands) graph.samples.loadSample(b);

    const frames = Array.from({ length: 64 }, (_, i) =>
      makeFrame('p1', {
        rpm: 2000 + (i / 63) * 5800,
        load: i < 42 ? 1 : 0.05,
        speed: 25 + i * 0.9,
        gear: 2 + Math.floor(i / 22),
      }),
    );

    const outL = new Float32Array(BLOCK);
    const outR = new Float32Array(BLOCK);

    // Warmup JIT thoroughly (matches audioCore.test.ts: tier up setFrame + render paths)
    for (let k = 0; k < 4_000; k++) graph.setFrame(frames[k & 63]!);
    for (let q = 0; q < 5000; q++) {
      if (q % 6 === 0) graph.setFrame(frames[(q / 6) & 63]!);
      graph.render(outL, outR);
    }

    // CPU check for 4 s
    const quanta4s = Math.ceil((4 * RATE) / BLOCK);
    const cpuBefore = process.cpuUsage();
    for (let q = 0; q < quanta4s; q++) {
      if (q % 6 === 0) graph.setFrame(frames[(q / 6) & 63]!);
      graph.render(outL, outR);
    }
    const cpuDelta = process.cpuUsage(cpuBefore);
    expect((cpuDelta.user + cpuDelta.system) / 1000).toBeLessThan(1_200);

    type ProfNode = { callFrame: { url: string; functionName: string; lineNumber?: number }; selfSize?: number; children?: unknown[] };
    const measureAlloc = async (runFn: () => void, quanta: number): Promise<{ bytesPerQ: number; gcCount: number; topSites: string }> => {
      let gcCount = 0;
      const obs = new PerformanceObserver((list) => { gcCount += list.getEntries().length; });
      obs.observe({ entryTypes: ['gc'] });
      const session = new Session();
      session.connect();
      await session.post('HeapProfiler.enable');
      await session.post('HeapProfiler.startSampling', {
        samplingInterval: 256,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      } as Record<string, unknown>);
      runFn();
      const { profile } = (await session.post('HeapProfiler.stopSampling')) as { profile: { head: ProfNode } };
      session.disconnect();
      obs.disconnect();
      let audioBytes = 0;
      const bySite = new Map<string, number>();
      const walk = (node: ProfNode, audioRoot: string | null): void => {
        const isAudio = /src\/audio/.test(node.callFrame.url);
        const site = isAudio
          ? `${node.callFrame.functionName}@${node.callFrame.url.split('/src/')[1]}:${(node.callFrame.lineNumber ?? 0) + 1}`
          : audioRoot;
        if (site && node.selfSize) {
          audioBytes += node.selfSize;
          const label = isAudio ? site : `${site} -> ${node.callFrame.functionName || 'builtin'}`;
          bySite.set(label, (bySite.get(label) ?? 0) + node.selfSize);
        }
        if (node.children) for (const child of node.children) walk(child as ProfNode, site);
      };
      walk(profile.head, null);
      const topSites = [...bySite].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}=${(v / quanta).toFixed(1)}B/q`).join(', ');
      return { bytesPerQ: audioBytes / quanta, gcCount, topSites };
    };

    const steadyQ = 6_000;
    const steadyRes = await measureAlloc(() => {
      for (let q = 0; q < steadyQ; q++) graph.render(outL, outR);
    }, steadyQ);
    expect(steadyRes.bytesPerQ, `steady alloc: ${steadyRes.topSites}`).toBeLessThan(8);
    expect(steadyRes.gcCount).toBeLessThanOrEqual(1);

    const dynQ = 5_000;
    const dynRes = await measureAlloc(() => {
      for (let q = 0; q < dynQ; q++) {
        if (q % 6 === 0) graph.setFrame(frames[(q / 6) & 63]!);
        graph.render(outL, outR);
      }
    }, dynQ);
    expect(dynRes.bytesPerQ, `dynamic alloc: ${dynRes.topSites}`).toBeLessThan(12);
    expect(dynRes.gcCount).toBeLessThanOrEqual(1);

    // Denormal check after EV idle at 0 RPM
    graph.setCar('nevera');
    graph.setFrame(makeFrame('nevera', { rpm: 0, load: 0, speed: 0, gear: 1 }));
    for (let q = 0; q < 4_000; q++) graph.render(outL, outR);
    expect(graph.hasSubnormalState()).toBe(false);
    expect(rig.hasSubnormalState()).toBe(false);
  });
});
