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
import { CARS, carById } from '../src/car/catalog';
import type { CarId } from '../src/car/catalog/types';

const RATE = 48_000;
const BLOCK = 128;
const ALL_CARS: readonly CarId[] = CARS.map((c) => c.spec.id);
const ICE_CARS: readonly CarId[] = ['gt3', 'vanquish', 'emira', 'p1', '765lt', 'w1', 'one1', 'jesko'];
const CROSS_PLANE_V8: readonly CarId[] = ['gt3', 'one1'];
const FLAT_PLANE_V8: readonly CarId[] = ['p1', '765lt', 'w1', 'jesko'];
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

describe('10-car engine recipes wired to src/car/catalog', () => {
  it('defines verified recipes for all 10 catalog cars matching idle, redline, and gear counts', () => {
    expect(ALL_CARS.length).toBe(10);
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
  });
});

describe('10-car physical synthesis core (zero engine samples loaded)', () => {
  it('hits exact firing-order Goertzel peaks within ±3% at 4000 RPM WOT for all 8 ICE cars', () => {
    const expectedHz: Record<string, number> = {
      emira: 200,
      gt3: 266.7,
      p1: 266.7,
      '765lt': 266.7,
      w1: 266.7,
      one1: 266.7,
      jesko: 266.7,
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

  it('has WOT spectral centroid ≥ 18% higher than off-load overrun for all 8 ICE cars', () => {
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

  it('makes every pair of the 10 cars differ by ≥ 10% in spectral centroid or harmonic-ratio vector and keeps all samples finite in [-1, 1]', () => {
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
    expect(maxStep, `max step across band crossfades & eviction`).toBeLessThan(0.05);
    // Still producing healthy synthesis audio after eviction
    expect(rms(out.left.subarray(Math.floor(2.5 * RATE)))).toBeGreaterThan(0.02);
  });

  it('blends the real recorded engine layers in manifest.json cleanly without jumps or clicks', () => {
    const manifest = parseManifest(JSON.parse(readFileSync(path.join(AUDIO_DIR, 'manifest.json'), 'utf8')));
    const recordedCars: readonly CarId[] = ['gt3', 'vanquish', '765lt'];

    for (const carId of recordedCars) {
      const entries = manifest.entries.filter((e) => e.car === carId);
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
      expect(maxStep, `${carId} real sample sweep max step`).toBeLessThan(0.05);
    }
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
