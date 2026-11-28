import { Session } from 'node:inspector/promises';
import { PerformanceObserver } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { dbToGain, OversampledSaturator, SmoothedBiquad } from '../src/audio/dsp/primitives';
import { CabinResonator, SpaceReverb } from '../src/audio/dsp/reverb';
import {
  computeSpatialParams,
  computeSpatialParamsInto,
  createMutableSpatialParams,
  SpatialProcessor,
} from '../src/audio/dsp/spatial';
import { SoundGraph, TruePeakLimiter } from '../src/audio/mixer/graph';
import {
  dbfs,
  decodeWavToInt16,
  encodeWav16,
  goertzel,
  integratedLufs,
  measureLoopSeamDbfs,
  measureRt60,
  OfflineRenderer,
  peak,
  rms,
  truePeak8x,
} from '../src/audio/offline';
import { SamplePlayer } from '../src/audio/samples/player';
import { defaultAudioFrame, type BusId, type LoadedSample } from '../src/audio/types';

const RATE = 48_000;
const BLOCK = 128;

function makeSine(
  freqHz: number,
  length: number,
  amp = 1,
  offset = 0,
  phase = 0,
  sampleRate = RATE,
): Float32Array {
  const out = new Float32Array(length);
  const w = (2 * Math.PI * freqHz) / sampleRate;
  for (let i = 0; i < length; i++) out[i] = Math.sin(w * (i + offset) + phase) * amp;
  return out;
}

function makeInt16Sine(freqHz: number, length: number, amp = 0.7, sampleRate = RATE): Int16Array {
  const out = new Int16Array(length);
  const w = (2 * Math.PI * freqHz) / sampleRate;
  for (let i = 0; i < length; i++) out[i] = Math.round(Math.sin(w * i) * amp * 32767);
  return out;
}

function renderBlocks(
  graph: SoundGraph,
  blocks: number,
  feed?: (g: SoundGraph, blockIdx: number) => void,
  radioAt?: (blockIdx: number) => [Float32Array | undefined, Float32Array | undefined],
): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(blocks * BLOCK);
  const right = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    feed?.(graph, b);
    const [rL, rR] = radioAt ? radioAt(b) : [undefined, undefined];
    graph.render(left.subarray(b * BLOCK, (b + 1) * BLOCK), right.subarray(b * BLOCK, (b + 1) * BLOCK), rL, rR);
  }
  return { left, right };
}

describe('audio core DSP primitives', () => {
  it('suppresses all non-harmonic aliases (including 16 kHz) below -48 dB on a 10 kHz sine and handles dbToGain(-Infinity)', () => {
    expect(dbToGain(-Infinity)).toBe(0);

    const sat = new OversampledSaturator(2.2, 0.15);
    const n = RATE;
    const out = new Float32Array(n);
    const w = (2 * Math.PI * 10_000) / RATE;
    for (let i = 0; i < n; i++) out[i] = sat.process(Math.sin(w * i) * 0.9);
    const steady = out.subarray(2048, 2048 + 45_600);
    const fundamental = goertzel(steady, 10_000, RATE);
    expect(fundamental).toBeGreaterThan(0.2);

    let worstAliasDb = -Infinity;
    let aliasEnergy = 0;
    for (let f = 500; f < 24_000; f += 500) {
      if (f === 10_000 || f === 20_000) continue;
      const mag = goertzel(steady, f, RATE);
      aliasEnergy += mag * mag;
      const db = 20 * Math.log10(Math.max(mag, 1e-12) / fundamental);
      if (db > worstAliasDb) worstAliasDb = db;
    }
    const alias16kDb = 20 * Math.log10(Math.max(goertzel(steady, 16_000, RATE), 1e-12) / fundamental);
    const totalAliasDb = 20 * Math.log10(Math.sqrt(Math.max(aliasEnergy, 1e-24)) / fundamental);
    expect(alias16kDb).toBeLessThan(-48);
    expect(worstAliasDb).toBeLessThan(-48);
    expect(totalAliasDb).toBeLessThan(-48);

    const naive = new Float32Array(n);
    for (let i = 0; i < n; i++) naive[i] = Math.tanh(Math.sin(w * i) * 0.9 * 2.2);
    const naiveSteady = naive.subarray(2048, 2048 + 45_600);
    const naiveFund = goertzel(naiveSteady, 10_000, RATE);
    const naiveAlias18k = 20 * Math.log10(goertzel(naiveSteady, 18_000, RATE) / naiveFund);
    expect(worstAliasDb).toBeLessThan(naiveAlias18k - 20);
  });

  it('smooths abrupt SmoothedBiquad changes (< 0.02 step) in both run() and processBlock() and flushes denormals', () => {
    const filter = new SmoothedBiquad('lowpass', RATE, 250, 0.707);
    const input = makeSine(150, RATE, 0.5);
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      if (i === 12_000) filter.setTarget(8_000, 3.5);
      if (i === 24_000) filter.setTarget(250, 0.707);
      out[i] = filter.run(input[i]!);
    }
    let maxStep = 0;
    for (let i = 2000; i < out.length; i++) {
      const step = Math.abs(out[i]! - out[i - 1]!);
      if (step > maxStep) maxStep = step;
    }
    expect(maxStep).toBeLessThan(0.02);
    expect(out.every((v) => Number.isFinite(v))).toBe(true);

    // Same abrupt jump through sub-block processBlock() must also stay < 0.02 step
    const blkFilter = new SmoothedBiquad('lowpass', RATE, 250, 0.707);
    const blkOut = new Float32Array(input.length);
    for (let at = 0; at + BLOCK <= input.length; at += BLOCK) {
      if (at === 12_032) blkFilter.setTarget(8_000, 3.5);
      if (at === 24_064) blkFilter.setTarget(250, 0.707);
      blkFilter.processBlockTo(input.subarray(at, at + BLOCK), blkOut.subarray(at, at + BLOCK), BLOCK);
    }
    let blkMaxStep = 0;
    for (let i = 2000; i < blkOut.length; i++) {
      const step = Math.abs(blkOut[i]! - blkOut[i - 1]!);
      if (step > blkMaxStep) blkMaxStep = step;
    }
    expect(blkMaxStep).toBeLessThan(0.02);

    // Denormal flush check in BOTH run() and processBlock() paths
    const runBq = new SmoothedBiquad('lowpass', RATE, 1_000);
    runBq.run(1);
    for (let i = 0; i < 200_000; i++) runBq.run(0);
    expect(runBq.hasSubnormalState()).toBe(false);

    const silence = new Float32Array(BLOCK);
    for (let b = 0; b < 500; b++) {
      silence.fill(0);
      filter.processBlock(silence, BLOCK);
    }
    expect(filter.hasSubnormalState()).toBe(false);
  });
});

describe('spatialiser', () => {
  it('attenuates rear >= 2.5 dB at 6 kHz, produces 0.3–0.55 ms ITD at ±90°, clamps closing/receding Doppler, and adds elevation cue', () => {
    const listener = {
      pos: [0, 1.2, 0] as const,
      vel: [0, 0, 0] as const,
      fwd: [0, 0, -1] as const,
      right: [1, 0, 0] as const,
    };

    const frontProc = new SpatialProcessor(RATE);
    const rearProc = new SpatialProcessor(RATE);
    const tone = makeSine(6_000, RATE / 2, 0.5);
    const frontL = new Float32Array(tone.length);
    const frontR = new Float32Array(tone.length);
    const rearL = new Float32Array(tone.length);
    const rearR = new Float32Array(tone.length);

    frontProc.updateFrom(listener, [0, 1.2, -10], [0, 0, 0], 10, true);
    rearProc.updateFrom(listener, [0, 1.2, 10], [0, 0, 0], 10, true);
    frontProc.processBlock(tone, frontL, frontR);
    rearProc.processBlock(tone, rearL, rearR);

    const rearAttenDb = 20 * Math.log10(goertzel(frontL.subarray(2048), 6_000, RATE) / Math.max(goertzel(rearL.subarray(2048), 6_000, RATE), 1e-12));
    expect(rearAttenDb).toBeGreaterThanOrEqual(2.5);

    const measureItdMs = (xPos: number): number => {
      const proc = new SpatialProcessor(RATE);
      proc.updateFrom(listener, [xPos, 1.2, 0], [0, 0, 0], 10, true);
      const impulse = new Float32Array(256);
      impulse[32] = 1;
      const outL = new Float32Array(256);
      const outR = new Float32Array(256);
      proc.processBlock(impulse, outL, outR);
      const arrival = (buf: Float32Array): number => {
        let maxIdx = 0;
        let maxVal = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = Math.abs(buf[i]!);
          if (v > maxVal) { maxVal = v; maxIdx = i; }
        }
        let num = 0, den = 0;
        for (let i = Math.max(0, maxIdx - 2); i <= Math.min(buf.length - 1, maxIdx + 2); i++) {
          const w = buf[i]! * buf[i]!;
          num += i * w; den += w;
        }
        return den > 0 ? num / den : maxIdx;
      };
      return ((arrival(outL) - arrival(outR)) / RATE) * 1000;
    };

    const rightItdMs = measureItdMs(10);
    const leftItdMs = measureItdMs(-10);
    expect(rightItdMs).toBeGreaterThanOrEqual(0.3);
    expect(rightItdMs).toBeLessThanOrEqual(0.55);
    expect(-leftItdMs).toBeGreaterThanOrEqual(0.3);
    expect(-leftItdMs).toBeLessThanOrEqual(0.55);

    // Elevation high-shelf boost for overhead source
    const levelProc = new SpatialProcessor(RATE);
    const overProc = new SpatialProcessor(RATE);
    const hiTone = makeSine(8_000, RATE / 2, 0.5);
    const lvlL = new Float32Array(hiTone.length), lvlR = new Float32Array(hiTone.length);
    const ovL = new Float32Array(hiTone.length), ovR = new Float32Array(hiTone.length);
    levelProc.updateFrom(listener, [0, 1.2, -20], [0, 0, 0], 20, true);
    overProc.updateFrom(listener, [0, 21.2, 0], [0, 0, 0], 20, true);
    levelProc.processBlock(hiTone, lvlL, lvlR);
    overProc.processBlock(hiTone, ovL, ovR);
    const elevDiffDb = 20 * Math.log10(goertzel(ovL.subarray(2048), 8_000, RATE) / Math.max(goertzel(lvlL.subarray(2048), 8_000, RATE), 1e-12));
    expect(elevDiffDb).toBeGreaterThanOrEqual(1.0);

    // Closing AND receding Doppler + clamp bounds + reusable output struct
    const scratch = createMutableSpatialParams();
    computeSpatialParamsInto(listener, [0, 1.2, -50], [0, 0, 60], 10, scratch);
    const closing = computeSpatialParams({ listener, sourcePos: [0, 1.2, -50], sourceVel: [0, 0, 60], dRef: 10 });
    const receding = computeSpatialParams({ listener, sourcePos: [0, 1.2, -50], sourceVel: [0, 0, -60], dRef: 10 });
    expect(scratch.doppler).toBeCloseTo(closing.doppler, 6);
    expect(closing.doppler).toBeGreaterThan(1.15);
    expect(closing.doppler).toBeLessThanOrEqual(1.55);
    expect(receding.doppler).toBeLessThan(0.88);
    expect(receding.doppler).toBeGreaterThanOrEqual(0.65);
  });
});

describe('reverb and cabin resonator', () => {
  function captureReverbIr(setup: (rev: SpaceReverb) => void, seconds: number): { left: Float32Array; right: Float32Array } {
    const rev = new SpaceReverb(RATE);
    setup(rev);
    const total = Math.ceil((seconds * RATE) / BLOCK) * BLOCK;
    const left = new Float32Array(total), right = new Float32Array(total);
    const inL = new Float32Array(BLOCK), inR = new Float32Array(BLOCK);
    for (let at = 0; at < total; at += BLOCK) {
      inL.fill(0); inR.fill(0);
      if (at === 0) { inL[0] = 1; inR[0] = 1; }
      rev.processBlock(inL, inR, left.subarray(at, at + BLOCK), right.subarray(at, at + BLOCK));
    }
    return { left, right };
  }

  it('meets Schroeder RT60 targets for all 5 presets and left-biased cutting ER >= 3 dB', () => {
    const open = captureReverbIr((r) => r.setPreset('open', true), 1.0);
    expect(measureRt60(open.left, RATE)).toBeGreaterThanOrEqual(0.18);
    expect(measureRt60(open.left, RATE)).toBeLessThanOrEqual(0.28);

    const cutting = captureReverbIr((r) => r.setPreset('cutting', true), 1.5);
    const cuttingRt = measureRt60(cutting.left, RATE);
    expect(cuttingRt).toBeGreaterThanOrEqual(0.45);
    expect(cuttingRt).toBeLessThanOrEqual(0.68);
    const erStart = Math.round(0.01 * RATE), erEnd = Math.round(0.05 * RATE);
    expect(20 * Math.log10(rms(cutting.left.subarray(erStart, erEnd)) / Math.max(rms(cutting.right.subarray(erStart, erEnd)), 1e-12))).toBeGreaterThanOrEqual(3.0);

    const bridge = captureReverbIr((r) => r.setPreset('bridge', true), 1.5);
    expect(measureRt60(bridge.left, RATE)).toBeGreaterThanOrEqual(0.35);
    expect(measureRt60(bridge.left, RATE)).toBeLessThanOrEqual(0.55);

    const tunnel = captureReverbIr((r) => r.setPreset('tunnel', true), 3.0);
    expect(measureRt60(tunnel.left, RATE)).toBeGreaterThanOrEqual(1.6);
    expect(measureRt60(tunnel.left, RATE)).toBeLessThanOrEqual(2.1);

    const cabin = new CabinResonator(RATE);
    const cabinLen = Math.ceil((0.5 * RATE) / BLOCK) * BLOCK;
    const cabinL = new Float32Array(cabinLen), cabinR = new Float32Array(cabinLen);
    const inL = new Float32Array(BLOCK), inR = new Float32Array(BLOCK);
    for (let at = 0; at < cabinLen; at += BLOCK) {
      inL.fill(0); inR.fill(0);
      if (at === 0) { inL[0] = 1; inR[0] = 1; }
      cabin.processBlock(inL, inR, cabinL.subarray(at, at + BLOCK), cabinR.subarray(at, at + BLOCK));
    }
    const cabinRt = measureRt60(cabinL, RATE);
    expect(cabinRt).toBeGreaterThanOrEqual(0.06);
    expect(cabinRt).toBeLessThanOrEqual(0.13);
  });
});

describe('SoundGraph ducking, reverb, cockpit, cinema, photo, radio, and limiting', () => {
  it('ducks RadioBus 9–11 dB within 25–45 ms on ImpactBus (isolated via impact subtraction across frequencies)', () => {
    const duration = 0.6;
    const total = Math.ceil((duration * RATE) / BLOCK) * BLOCK;
    const radioL = makeSine(440, total, 0.2), radioR = makeSine(440, total, 0.2);
    const impactStart = Math.round(0.2 * RATE), impactEnd = impactStart + Math.round(0.06 * RATE);
    const winStart = impactStart + Math.round(0.025 * RATE), winEnd = impactStart + Math.round(0.045 * RATE);

    for (const impactFreq of [100, 180]) {
      const ref = new OfflineRenderer(RATE).render(duration, () => defaultAudioFrame(), radioL, radioR);
      const renderImpact = (withRadio: boolean): Float32Array => {
        const renderer = new OfflineRenderer(RATE);
        let cursor = 0;
        return renderer.render(
          duration,
          () => {
            if (cursor >= impactStart && cursor < impactEnd) {
              const imp = makeSine(impactFreq, BLOCK, 0.5, cursor);
              renderer.graph.injectBus('impact', imp, imp);
            }
            cursor += BLOCK;
            return defaultAudioFrame();
          },
          withRadio ? radioL : undefined,
          withRadio ? radioR : undefined,
        ).left;
      };
      const both = renderImpact(true), impactOnly = renderImpact(false);
      const radioOnly = new Float32Array(winEnd - winStart);
      for (let i = 0; i < radioOnly.length; i++) radioOnly[i] = both[winStart + i]! - impactOnly[winStart + i]!;
      const duckDb = 20 * Math.log10(rms(ref.left.subarray(winStart, winEnd)) / Math.max(rms(radioOnly), 1e-12));
      expect(duckDb).toBeGreaterThanOrEqual(9.0);
      expect(duckDb).toBeLessThanOrEqual(11.0);
    }
  });

  it('exercises graph-level reverb, all sidechain ducking paths, tunnel ambience duck, and mono radio', () => {
    const measureTail = (tunnel: number): number => {
      const g = new SoundGraph(RATE);
      g.setFrame({ ...defaultAudioFrame(), env: { ...defaultAudioFrame().env, tunnel } });
      const res = renderBlocks(g, 200, (graph, b) => {
        if (b === 5) {
          const imp = new Float32Array(BLOCK); imp[0] = 0.8;
          graph.injectBus('engine', imp, imp);
        }
      });
      return rms(res.left.subarray(Math.round(0.2 * RATE), Math.round(0.5 * RATE)));
    };
    expect(20 * Math.log10(measureTail(1) / Math.max(measureTail(0), 1e-12))).toBeGreaterThanOrEqual(10.0);

    const measureBusDuckDb = (bus: BusId, setupTrigger: (g: SoundGraph, b: number) => void, blocks = 220, radioTone = false): number => {
      const runPass = (withTarget: boolean, withTrigger: boolean): Float32Array => {
        const g = new SoundGraph(RATE);
        const res = renderBlocks(
          g,
          blocks,
          (graph, b) => {
            if (withTrigger) setupTrigger(graph, b);
            if (withTarget && !radioTone) {
              const t = makeSine(440, BLOCK, 0.15, b * BLOCK);
              graph.injectBus(bus, t, t);
            }
          },
          radioTone && withTarget ? (b) => { const t = makeSine(440, BLOCK, 0.15, b * BLOCK); return [t, t]; } : undefined,
        );
        return res.left.subarray(blocks * BLOCK - 4800);
      };
      const ref = runPass(true, false), trigOnly = runPass(false, true), both = runPass(true, true);
      const isolated = new Float32Array(ref.length);
      for (let i = 0; i < ref.length; i++) isolated[i] = both[i]! - trigOnly[i]!;
      return 20 * Math.log10(rms(ref) / Math.max(rms(isolated), 1e-12));
    };

    const impTrig = (g: SoundGraph, b: number) => { const x = makeSine(100, BLOCK, 0.45, b * BLOCK); g.injectBus('impact', x, x); };
    expect(measureBusDuckDb('engine', impTrig, 160)).toBeGreaterThanOrEqual(3.0);
    expect(measureBusDuckDb('engine', impTrig, 160)).toBeLessThanOrEqual(5.0);
    expect(measureBusDuckDb('ambience', impTrig, 160)).toBeGreaterThanOrEqual(7.0);
    expect(measureBusDuckDb('ambience', impTrig, 160)).toBeLessThanOrEqual(9.0);

    const sirenTrig = (g: SoundGraph, b: number) => {
      if (b === 0) g.setPolice({ units: [{ id: 1, pos: [0, 1.2, -5], vel: [0, 0, 0], siren: 'wail' }], helicopter: null });
    };
    const sirRad = measureBusDuckDb('radio', sirenTrig, 240, true);
    const sirAmb = measureBusDuckDb('ambience', sirenTrig, 240);
    expect(sirRad).toBeGreaterThanOrEqual(5.0);
    expect(sirRad).toBeLessThanOrEqual(7.0);
    expect(sirAmb).toBeGreaterThanOrEqual(3.0);
    expect(sirAmb).toBeLessThanOrEqual(5.0);

    const uiTrig = (g: SoundGraph, b: number) => { const x = makeSine(1_200, BLOCK, 0.12, b * BLOCK); g.injectBus('ui', x, x); };
    const uiRad = measureBusDuckDb('radio', uiTrig, 200, true);
    const uiEng = measureBusDuckDb('engine', uiTrig, 200);
    expect(uiRad).toBeGreaterThanOrEqual(5.0);
    expect(uiRad).toBeLessThanOrEqual(7.0);
    expect(uiEng).toBeGreaterThanOrEqual(1.8);
    expect(uiEng).toBeLessThanOrEqual(3.2);

    const speedAmb = measureBusDuckDb('ambience', (g, b) => {
      if (b === 0) g.setFrame({ ...defaultAudioFrame(), chassis: { ...defaultAudioFrame().chassis, speed: 90 } });
    }, 280);
    expect(speedAmb).toBeGreaterThanOrEqual(12.0);
    expect(speedAmb).toBeLessThanOrEqual(15.5);

    const tunnelAmb = measureBusDuckDb('ambience', (g, b) => {
      if (b === 0) g.setFrame({ ...defaultAudioFrame(), env: { ...defaultAudioFrame().env, tunnel: 1 } });
    }, 200);
    expect(tunnelAmb).toBeGreaterThanOrEqual(15.0);

    // Left-only mono radio input produces stereo output
    const monoGraph = new SoundGraph(RATE);
    const monoOut = renderBlocks(monoGraph, 40, undefined, (b) => [makeSine(440, BLOCK, 0.3, b * BLOCK), undefined]);
    expect(rms(monoOut.left.subarray(1024))).toBeGreaterThan(0.1);
    expect(rms(monoOut.right.subarray(1024))).toBeGreaterThan(0.1);

    // Short injectBus (< 128 samples) does not leak stale tail
    const injGraph = new SoundGraph(RATE);
    const full = new Float32Array(BLOCK).fill(0.5), short = new Float32Array(16).fill(0.2);
    const oL = new Float32Array(BLOCK), oR = new Float32Array(BLOCK);
    injGraph.injectBus('ui', full, full); injGraph.render(oL, oR);
    injGraph.injectBus('ui', short, short); injGraph.render(oL, oR);
    expect(peak(oL.subarray(64))).toBeLessThan(1e-5);
  });

  it('isolates cockpit exterior frequencies on both world and engine while adding band-limited 65–140 Hz firewall bass', () => {
    const levelFor = (car: 'gt3' | 'vanquish', view: 'chase' | 'cockpit', bus: 'engine' | 'world', freqHz: number): number => {
      const g = new SoundGraph(RATE);
      g.setCar(car);
      g.setFrame({ ...defaultAudioFrame(), camera: { ...defaultAudioFrame().camera, view } });
      const res = renderBlocks(g, 260, (graph, b) => {
        const s = makeSine(freqHz, BLOCK, 0.2, b * BLOCK);
        graph.injectBus(bus, s, s);
      });
      return rms(res.left.subarray(-4800));
    };

    expect(20 * Math.log10(levelFor('gt3', 'cockpit', 'engine', 4_000) / levelFor('gt3', 'chase', 'engine', 4_000))).toBeLessThanOrEqual(-18.0);
    expect(20 * Math.log10(levelFor('gt3', 'cockpit', 'world', 4_000) / levelFor('gt3', 'chase', 'world', 4_000))).toBeLessThanOrEqual(-18.0);
    const eng100Db = 20 * Math.log10(levelFor('gt3', 'cockpit', 'engine', 100) / levelFor('gt3', 'chase', 'engine', 100));
    const wrd100Db = 20 * Math.log10(levelFor('gt3', 'cockpit', 'world', 100) / levelFor('gt3', 'chase', 'world', 100));
    expect(eng100Db).toBeGreaterThanOrEqual(2.0);
    expect(eng100Db).toBeLessThanOrEqual(6.0);
    expect(wrd100Db).toBeLessThanOrEqual(-5.0);
    expect(20 * Math.log10(levelFor('vanquish', 'cockpit', 'engine', 4_000) / levelFor('gt3', 'cockpit', 'engine', 4_000))).toBeGreaterThanOrEqual(6.0);

    const cabinTail = (view: 'chase' | 'cockpit'): number => {
      const g = new SoundGraph(RATE);
      g.setCar('gt3');
      g.setFrame({ ...defaultAudioFrame(), camera: { ...defaultAudioFrame().camera, view, cut: true } });
      const res = renderBlocks(g, 80, (graph, b) => {
        if (b === 4) { const imp = new Float32Array(BLOCK); imp[0] = 0.8; graph.injectBus('engine', imp, imp); }
      });
      return rms(res.left.subarray(4 * BLOCK + 400, 4 * BLOCK + 2400));
    };
    expect(cabinTail('cockpit')).toBeGreaterThan(cabinTail('chase') * 1.4);
  });

  it('exposes listener velocity, crossfades cinema without clicks, applies radio EQ, and dims radio/engine in photo mode', () => {
    const g = new SoundGraph(RATE);
    const base = defaultAudioFrame();
    g.setFrame({ ...base, dt: 0.05, camera: { ...base.camera, pos: [0, 2, 0], cut: true } });
    g.setFrame({ ...base, dt: 0.05, camera: { ...base.camera, pos: [0, 2, -2], cut: false } });
    expect(g.getListenerState().vel[2]).toBeCloseTo(-40, 2);

    // Cinema spatialisation & Doppler
    const cinemaFar = new SoundGraph(RATE);
    cinemaFar.setFrame({
      ...base,
      camera: { ...base.camera, view: 'cinema', pos: [0, 2, 0], fwd: [0, 0, -1], right: [1, 0, 0], carPos: [30, 1, -20], carVel: [0, 0, 50], cut: true },
    });
    expect(cinemaFar.getCinemaDoppler()).toBeGreaterThan(1.05);
    const cRes = renderBlocks(cinemaFar, 80, (graph, b) => {
      const s = makeSine(400, BLOCK, 0.3, b * BLOCK);
      graph.injectBus('engine', s, s);
    });
    expect(rms(cRes.right.subarray(-2400))).toBeGreaterThan(rms(cRes.left.subarray(-2400)) * 1.5);

    // N2: Smooth cinema <-> chase crossfade when cut:false (no jump > 0.03)
    for (const [from, to] of [['chase', 'cinema'], ['cinema', 'chase']] as const) {
      const cg = new SoundGraph(RATE);
      const fr = (view: 'chase' | 'cinema') => ({
        ...base,
        camera: { ...base.camera, view, pos: [0, 2, 0] as const, carPos: [40, 1, -30] as const, cut: false },
      });
      cg.setFrame(fr(from));
      const out = renderBlocks(cg, 600, (graph, b) => {
        if (b === 400) graph.setFrame(fr(to));
        const s = makeSine(200, BLOCK, 0.4, b * BLOCK);
        graph.injectBus('engine', s, s);
      }).left;
      let maxJump = 0;
      for (let i = 400 * BLOCK - 4; i < 405 * BLOCK; i++) {
        const d = Math.abs(out[i]! - out[i - 1]!);
        if (d > maxJump) maxJump = d;
      }
      expect(maxJump).toBeLessThan(0.03);
    }

    // RadioBus is brighter in cockpit than exterior chase at 8 kHz
    const radioLevel = (view: 'cockpit' | 'chase' | 'photo', freq = 8_000): number => {
      const rg = new SoundGraph(RATE);
      rg.setFrame({ ...base, camera: { ...base.camera, view, cut: true } });
      const res = renderBlocks(rg, 120, undefined, (b) => {
        const t = makeSine(freq, BLOCK, 0.25, b * BLOCK);
        return [t, t];
      });
      return rms(res.left.subarray(-2400));
    };
    expect(20 * Math.log10(radioLevel('cockpit') / radioLevel('chase'))).toBeGreaterThanOrEqual(3.0);

    // Photo mode mutes dynamic engine, dims radio >= 9 dB vs chase, keeps UI shutter dry
    expect(20 * Math.log10(radioLevel('chase', 440) / Math.max(radioLevel('photo', 440), 1e-12))).toBeGreaterThanOrEqual(9.0);
    const pg = new SoundGraph(RATE);
    pg.setFrame({ ...base, camera: { ...base.camera, view: 'photo' } });
    const pEng = renderBlocks(pg, 160, (graph, b) => { const s = makeSine(300, BLOCK, 0.3, b * BLOCK); graph.injectBus('engine', s, s); });
    expect(rms(pEng.left.subarray(-2400))).toBeLessThan(1e-3);
    const pUi = renderBlocks(pg, 60, (graph, b) => { const s = makeSine(1_000, BLOCK, 0.2, b * BLOCK); graph.injectBus('ui', s, s); });
    expect(rms(pUi.left.subarray(-2400))).toBeGreaterThan(0.1);
  });

  it('caps +12 dB overload (including 12 kHz @ 45° inter-sample peak) to <= -1.0 dBTP under independent 8x sinc measurement', () => {
    for (const [freqHz, phase] of [[12_000, Math.PI / 4], [11_025, 0.3], [15_000, 0.7], [1_000, 0]] as const) {
      const limiter = new TruePeakLimiter(RATE);
      const n = 9_600;
      const inL = makeSine(freqHz, n, 4.0, 0, phase), inR = makeSine(freqHz, n, 4.0, 0, phase + 0.2);
      inL[4000] = 4.0; inR[4000] = -4.0;
      const outL = new Float32Array(n), outR = new Float32Array(n);
      for (let at = 0; at < n; at += BLOCK) {
        limiter.processBlock(inL.subarray(at, at + BLOCK), inR.subarray(at, at + BLOCK), outL.subarray(at, at + BLOCK), outR.subarray(at, at + BLOCK));
      }
      expect(peak(outL)).toBeLessThanOrEqual(0.891);
      expect(peak(outR)).toBeLessThanOrEqual(0.891);
      expect(dbfs(truePeak8x(outL.subarray(2000, 8000)))).toBeLessThanOrEqual(-1.0);
      expect(dbfs(truePeak8x(outR.subarray(2000, 8000)))).toBeLessThanOrEqual(-1.0);
      expect(outL.every((v) => Number.isFinite(v))).toBe(true);
    }

    const graph = new SoundGraph(RATE);
    const gOutL = new Float32Array(BLOCK), gOutR = new Float32Array(BLOCK);
    const hot = makeSine(12_000, BLOCK, 4.0, 0, Math.PI / 4);
    for (let q = 0; q < 20; q++) {
      graph.injectBus('impact', hot, hot);
      graph.render(gOutL, gOutR);
      expect(peak(gOutL)).toBeLessThanOrEqual(0.891);
      expect(peak(gOutR)).toBeLessThanOrEqual(0.891);
    }
  });

  it('recovers cleanly from NaN / Infinity poisoning in buses, frames, and sample voices', () => {
    const poisons: Array<(g: SoundGraph) => void> = [
      (g) => { const x = new Float32Array(BLOCK); x[0] = Number.NaN; x[1] = Number.POSITIVE_INFINITY; g.injectBus('engine', x, x); g.render(new Float32Array(BLOCK), new Float32Array(BLOCK)); },
      (g) => { const base = defaultAudioFrame(); g.setFrame({ ...base, env: { ...base.env, walls: Number.NaN, tunnel: Number.POSITIVE_INFINITY } }); g.render(new Float32Array(BLOCK), new Float32Array(BLOCK)); g.setFrame(base); },
      (g) => { const base = defaultAudioFrame(); g.setFrame({ ...base, chassis: { ...base.chassis, speed: Number.NaN }, camera: { ...base.camera, pos: [Number.NaN, 2, 0] } }); g.render(new Float32Array(BLOCK), new Float32Array(BLOCK)); g.setFrame(base); },
    ];
    for (const poison of poisons) {
      const g = new SoundGraph(RATE);
      poison(g);
      const uiRes = renderBlocks(g, 60, (graph, b) => { const s = makeSine(1_000, BLOCK, 0.3, b * BLOCK); graph.injectBus('ui', s, s); });
      const ambRes = renderBlocks(g, 60, (graph, b) => { const s = makeSine(500, BLOCK, 0.3, b * BLOCK); graph.injectBus('ambience', s, s); });
      expect(uiRes.left.every((v) => Number.isFinite(v))).toBe(true);
      expect(ambRes.left.every((v) => Number.isFinite(v))).toBe(true);
      expect(rms(uiRes.left.subarray(-2400))).toBeGreaterThan(0.15);
      expect(rms(ambRes.left.subarray(-2400))).toBeGreaterThan(0.15);
    }

    const p = new SamplePlayer(RATE);
    p.loadSample({ id: 'tone', sampleRate: RATE, channels: 1, left: makeInt16Sine(440, 4800, 0.5), loopStart: 480, loopEnd: 4320 });
    const h = p.play('tone', { bus: 'engine', loop: true, rate: Number.NaN, gain: Number.NaN, pan: Number.NaN });
    expect(h).toBeGreaterThanOrEqual(0);
    const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
    p.renderVoiceTo(h, l, r);
    expect(l.every((v) => Number.isFinite(v))).toBe(true);
    expect(r.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('encodes/decodes WAV to Int16, measures LUFS, and validates seamless vs broken loop seams across 10 kHz sine and periodic noise', () => {
    const amp = Math.pow(10, -18 / 20);
    const toneL = makeSine(1_000, RATE * 2, amp), toneR = makeSine(1_000, RATE * 2, amp);
    const lufs = integratedLufs(toneL, toneR, RATE);
    expect(lufs).toBeGreaterThan(-19.0);
    expect(lufs).toBeLessThan(-17.0);

    const wav = encodeWav16(toneL.subarray(0, 1024), toneR.subarray(0, 1024), RATE);
    expect(wav.byteLength).toBe(44 + 1024 * 2 * 2);
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe('RIFF');
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe('WAVE');
    const decoded = decodeWavToInt16(wav);
    expect(decoded.sampleRate).toBe(RATE);
    expect(decoded.channels).toBe(2);
    expect(decoded.left.length).toBe(1024);
    expect(decoded.right?.length).toBe(1024);
    expect(Math.abs(decoded.left[12]! / 32768 - toneL[12]!)).toBeLessThan(1e-3);

    // Numerically stable seam checks: Float32 AND Int16 periodic 1/3/9/10/16 kHz sines, 100 Hz 60-harmonic, band-limited & white noise
    const N = 4800, s = 480;
    const per = (fn: (i: number) => number) => Float32Array.from({ length: N * 2 }, (_, i) => fn(((i - s) % N + N) % N));
    const toI16 = (f: Float32Array) => Int16Array.from(f, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
    for (const hz of [1_000, 3_000, 9_000, 10_000, 16_000]) {
      const f = per((i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));
      expect(measureLoopSeamDbfs(f, s, s + N)).toBeLessThanOrEqual(-50);
      expect(measureLoopSeamDbfs(toI16(f), s, s + N)).toBeLessThanOrEqual(-50);
    }
    const harm60 = per((i) => {
      let acc = 0;
      for (let h = 1; h <= 60; h++) acc += (0.5 / h) * Math.sin((2 * Math.PI * 100 * h * i) / RATE);
      return acc * 0.4;
    });
    expect(measureLoopSeamDbfs(harm60, s, s + N)).toBeLessThanOrEqual(-50);
    expect(measureLoopSeamDbfs(toI16(harm60), s, s + N)).toBeLessThanOrEqual(-50);

    const mkRnd = (seed0: number) => {
      let seed = seed0;
      return () => { seed = (seed * 48271) % 2147483647; return seed / 1073741823.5 - 1; };
    };
    const rnd = mkRnd(7);
    const comps = Array.from({ length: 120 }, () => [Math.round(1 + Math.abs(rnd()) * 400), rnd() * Math.PI] as const);
    const blNoise = per((i) => comps.reduce((a, [k, ph]) => a + 0.015 * Math.sin((2 * Math.PI * k * i) / N + ph), 0));
    expect(measureLoopSeamDbfs(blNoise, s, s + N)).toBeLessThanOrEqual(-50);
    expect(measureLoopSeamDbfs(toI16(blNoise), s, s + N)).toBeLessThanOrEqual(-50);

    // 60 seeds: periodic white noise passes <= -50 dBFS; 0.2 DC ramp on white noise fails (> -30 dBFS) 60/60
    for (let sd = 1; sd <= 60; sd++) {
      const r = mkRnd(sd * 997 + 13);
      const w = Float32Array.from({ length: N }, () => r() * 0.2);
      const pW = per((i) => w[i]!);
      expect(measureLoopSeamDbfs(pW, s, s + N)).toBeLessThanOrEqual(-50);
      if (sd <= 10) expect(measureLoopSeamDbfs(toI16(pW), s, s + N)).toBeLessThanOrEqual(-50);
      const rampW = Float32Array.from({ length: N * 2 }, (_, i) => {
        const k = ((i - s) % N + N) % N;
        return w[k]! + (0.2 * k) / N;
      });
      expect(measureLoopSeamDbfs(rampW, s, s + N)).toBeGreaterThan(-30);
    }

    // Broken loops: phase-flipped 1 kHz (> -25 dBFS), non-periodic 10 kHz, broken band-limited noise, quiet 0.2 step in varying loop
    const flip1k = makeSine(1_000, 4800, 0.5);
    for (let i = 2400; i < 4800; i++) flip1k[i] = -flip1k[i]!;
    expect(measureLoopSeamDbfs(flip1k, 480, 4320)).toBeGreaterThan(-25);

    const broken10k = makeSine(10_000, N * 2, 0.5);
    expect(measureLoopSeamDbfs(broken10k, s, s + N - 1)).toBeGreaterThan(-30);

    const brokenBl = blNoise.slice();
    for (let i = s + Math.floor(N / 2); i < brokenBl.length; i++) brokenBl[i] = -brokenBl[i]!;
    expect(measureLoopSeamDbfs(brokenBl, s, s + N)).toBeGreaterThan(-30);

    // Amplitude-varying loop (loud middle, quiet edges) with a 0.2 step at the seam
    const varyingStep = Float32Array.from({ length: N * 2 }, (_, i) => {
      const k = ((i - s) % N + N) % N;
      const env = 0.03 + 0.5 * Math.sin((Math.PI * k) / N) ** 2;
      return env * Math.sin((2 * Math.PI * 200 * k) / RATE) + (k >= N / 2 ? 0.2 : 0);
    });
    expect(measureLoopSeamDbfs(varyingStep, s, s + N)).toBeGreaterThan(-30);
    expect(measureLoopSeamDbfs(toI16(varyingStep), s, s + N)).toBeGreaterThan(-30);
  });
});

describe('SamplePlayer (handles, priority, fades, de-click, spatial onset & Doppler, 32-voice eviction)', () => {
  it('enforces generation handles, loop protection, click-free fades/de-click, spatial onset & Doppler, and 8-of-32 car eviction', () => {
    const player = new SamplePlayer(RATE);
    expect(player.play('does_not_exist', { bus: 'ui' })).toBe(-1);

    const dcBuf = new Int16Array(4800).fill(16_000);
    const shortBuf = new Int16Array(64).fill(16_000);
    player.loadSample({ id: 'short', sampleRate: RATE, channels: 1, left: shortBuf, loopStart: 0, loopEnd: 63 });
    player.loadSample({ id: 'dc_loop', sampleRate: RATE, channels: 1, left: dcBuf, loopStart: 480, loopEnd: 4320, crossfadeSamples: 480 });

    // Generation-tagged handles
    const hA = player.play('short', { bus: 'ui' });
    expect(player.isPlaying(hA)).toBe(true);
    player.renderVoiceTo(hA, new Float32Array(BLOCK), new Float32Array(BLOCK));
    expect(player.isPlaying(hA)).toBe(false);
    const hB = player.play('dc_loop', { bus: 'engine', loop: true });
    expect(hB).not.toBe(hA);
    player.stopVoice(hA);
    expect(player.isPlaying(hB)).toBe(true);
    player.stopAll();

    // Protected loop priority
    const loopHandles: number[] = [];
    for (let i = 0; i < 32; i++) loopHandles.push(player.play('dc_loop', { bus: 'engine', loop: true, gain: 0.02 }));
    expect(player.activeVoiceCount()).toBe(32);
    expect(player.play('short', { bus: 'ui' })).toBe(-1);
    expect(player.isPlaying(loopHandles[0]!)).toBe(true);
    player.stopAll();

    // Onset fade-in, pan preservation, pan smoothing, soft stopVoice release
    const v = player.play('dc_loop', { bus: 'engine', loop: true, gain: 1, pan: -1 });
    const l1 = new Float32Array(BLOCK), r1 = new Float32Array(BLOCK);
    player.renderVoiceTo(v, l1, r1);
    expect(Math.abs(l1[0]!)).toBeLessThan(0.05);
    for (let k = 0; k < 4; k++) { l1.fill(0); r1.fill(0); player.renderVoiceTo(v, l1, r1); }
    player.setVoiceParams(v, 1, 1);
    l1.fill(0); r1.fill(0); player.renderVoiceTo(v, l1, r1);
    expect(l1[BLOCK - 1]!).toBeGreaterThan(r1[BLOCK - 1]! * 3);
    const prevL = l1[BLOCK - 1]!;
    player.setVoiceParams(v, 1, 1, 1);
    l1.fill(0); r1.fill(0); player.renderVoiceTo(v, l1, r1);
    expect(Math.abs(l1[0]! - prevL)).toBeLessThan(0.05);
    const preStopL = l1[BLOCK - 1]!, preStopR = r1[BLOCK - 1]!;
    player.stopVoice(v);
    expect(player.isPlaying(v)).toBe(false);
    const relL = new Float32Array(BLOCK), relR = new Float32Array(BLOCK);
    player.renderVoiceTo(v, relL, relR);
    expect(Math.abs(relL[0]! - preStopL)).toBeLessThan(0.05);
    expect(Math.abs(relR[0]! - preStopR)).toBeLessThan(0.05);
    player.stopAll();

    // De-click tail through SoundGraph when unloading an actively playing loud sample
    const dg = new SoundGraph(RATE);
    dg.samples.loadSample({ id: 'dc_cut', car: 'p1', sampleRate: RATE, channels: 1, left: new Int16Array(4800).fill(12_000), loopStart: 480, loopEnd: 4320, crossfadeSamples: 480 });
    dg.samples.play('dc_cut', { bus: 'ui', loop: true, gain: 0.8 });
    const cutOut = renderBlocks(dg, 60, (graph, b) => { if (b === 30) graph.samples.unloadCar('p1'); }).left;
    let maxCutStep = 0;
    for (let i = 20 * BLOCK; i < 45 * BLOCK; i++) {
      const d = Math.abs(cutOut[i]! - cutOut[i - 1]!);
      if (d > maxCutStep) maxCutStep = d;
    }
    expect(maxCutStep).toBeLessThan(0.05);

    // N1: Spatial one-shot snaps gain/pan/rate on first spatial update (no loud centre burst at 100 m right)
    const sg = new SoundGraph(RATE);
    sg.samples.loadSample({ id: 'far_dc', sampleRate: RATE, channels: 1, left: new Int16Array(9600).fill(16_000), loopStart: 0, loopEnd: 9599, crossfadeSamples: 0 });
    sg.samples.play('far_dc', { bus: 'ui', gain: 1, spatial: { pos: [100, 1.2, 0], dRef: 10 } });
    const spOut = renderBlocks(sg, 40);
    const onsetPeakR = peak(spOut.right.subarray(0, 600));
    const settledRmsR = rms(spOut.right.subarray(2500, 4500));
    expect(20 * Math.log10(onsetPeakR / Math.max(settledRmsR, 1e-12))).toBeLessThan(2.0);
    expect(peak(spOut.left.subarray(0, 600))).toBeLessThan(settledRmsR * 0.25);

    // Calling setVoiceSpatial on an ALREADY-AUDIBLE non-spatial voice must ramp smoothly without a click
    const sgMid = new SoundGraph(RATE);
    sgMid.samples.loadSample({ id: 'mid_dc', sampleRate: RATE, channels: 1, left: new Int16Array(9600).fill(16_000), loopStart: 480, loopEnd: 9120, crossfadeSamples: 480 });
    const hMid = sgMid.samples.play('mid_dc', { bus: 'ui', loop: true, gain: 0.8 });
    const midOut = renderBlocks(sgMid, 40, (g, b) => {
      if (b === 15) g.samples.setVoiceSpatial(hMid, [80, 1.2, 0], [0, 0, 0], 10);
    });
    let maxSpatialJump = 0;
    for (let i = 14 * BLOCK; i < 20 * BLOCK; i++) {
      maxSpatialJump = Math.max(maxSpatialJump, Math.abs(midOut.left[i]! - midOut.left[i - 1]!), Math.abs(midOut.right[i]! - midOut.right[i - 1]!));
    }
    expect(maxSpatialJump).toBeLessThan(0.02);

    // Spatial-voice Doppler: approaching 400 Hz tone at 60 m/s shifts pitch > 1.15x (to ~485 Hz)
    const dopG = new SoundGraph(RATE);
    dopG.samples.loadSample({ id: 's400', sampleRate: RATE, channels: 1, left: makeInt16Sine(400, 9600, 0.5), loopStart: 960, loopEnd: 8640, crossfadeSamples: 960 });
    dopG.samples.play('s400', { bus: 'ui', loop: true, gain: 0.6, spatial: { pos: [0, 1.2, -40], vel: [0, 0, 60], dRef: 20 } });
    const dopOut = renderBlocks(dopG, 120).left.subarray(4096);
    expect(goertzel(dopOut, 485, RATE)).toBeGreaterThan(goertzel(dopOut, 400, RATE) * 3);

    // Seamless crossfaded loop on phase-mismatched 200 Hz sine
    const sharedSample: LoadedSample = {
      id: 'shared_bed', sampleRate: RATE, channels: 1, left: makeInt16Sine(200, 12_000, 0.5), loopStart: 1_920, loopEnd: 11_920, crossfadeSamples: 1_920,
    };
    player.loadSample(sharedSample);
    const vLoop = player.play('shared_bed', { bus: 'ambience', loop: true, gain: 1 });
    const outL = new Float32Array(24_000), outR = new Float32Array(24_000);
    for (let at = 0; at < outL.length; at += BLOCK) player.renderVoiceTo(vLoop, outL.subarray(at, at + BLOCK), outR.subarray(at, at + BLOCK));
    let maxClick = 0;
    for (let i = 2000; i < outL.length - 2; i++) maxClick = Math.max(maxClick, Math.abs(outL[i + 1]! - 2 * outL[i]! + outL[i - 1]!));
    expect(dbfs(maxClick)).toBeLessThanOrEqual(-50);
    player.stopAll();

    // Restored 8-of-32 voice per-car eviction check
    const gt3Band1: LoadedSample = { id: 'gt3_on_1', sampleRate: RATE, channels: 1, left: makeInt16Sine(150, 8_000, 0.5), loopStart: 960, loopEnd: 7_500, crossfadeSamples: 960, car: 'gt3', rpm: 2000, load: 'on' };
    const gt3Band2: LoadedSample = { id: 'gt3_on_2', sampleRate: RATE, channels: 1, left: makeInt16Sine(300, 8_000, 0.5), loopStart: 960, loopEnd: 7_500, crossfadeSamples: 960, car: 'gt3', rpm: 4000, load: 'on' };
    const jeskoBand1: LoadedSample = { id: 'jesko_on_1', sampleRate: RATE, channels: 1, left: makeInt16Sine(266, 8_000, 0.5), loopStart: 960, loopEnd: 7_500, crossfadeSamples: 960, car: 'jesko', rpm: 4000, load: 'on' };
    player.loadSample(gt3Band1);
    player.loadSample(gt3Band2);
    player.loadSample(jeskoBand1);
    const totalBefore = player.getDecodedBytes();
    for (let i = 0; i < 32; i++) {
      const id = i < 4 ? 'gt3_on_1' : i < 8 ? 'gt3_on_2' : i < 12 ? 'jesko_on_1' : 'shared_bed';
      expect(player.play(id, { bus: 'engine', loop: true, gain: 0.05, rate: 0.9 + (i % 5) * 0.05 })).toBeGreaterThanOrEqual(0);
    }
    expect(player.activeVoiceCount()).toBe(32);
    const gt3Bytes = gt3Band1.left.byteLength + gt3Band2.left.byteLength;
    expect(player.unloadCar('gt3')).toBe(gt3Bytes);
    expect(player.getDecodedBytes()).toBe(totalBefore - gt3Bytes);
    expect(player.activeVoiceCount()).toBe(24);
    expect(player.getSamplesForCar('gt3').length).toBe(0);
    expect(player.getSamplesForCar('jesko').length).toBe(1);
    expect(player.play('gt3_on_1', { bus: 'engine' })).toBe(-1);
  });
});

describe('SoundGraph CPU, dynamic zero-allocation driving, and denormal safety', () => {
  it('renders 4 s dynamic driving (varying walls, moving camera, mixed spatial voices) in < 1,200 ms CPU, < 24 B/q alloc, and zero denormals', async () => {
    const graph = new SoundGraph(RATE);
    const monoLoop = makeInt16Sine(220, 9_600, 0.25);
    const stereoR = makeInt16Sine(330, 9_600, 0.2);
    graph.samples.loadSample({ id: 'm', sampleRate: RATE, channels: 1, left: monoLoop, loopStart: 960, loopEnd: 8_640, crossfadeSamples: 960 });
    graph.samples.loadSample({ id: 'st', sampleRate: RATE, channels: 2, left: monoLoop, right: stereoR, loopStart: 960, loopEnd: 8_640, crossfadeSamples: 960 });
    graph.samples.loadSample({ id: 'lo', sampleRate: 24_000, channels: 1, left: monoLoop, loopStart: 960, loopEnd: 8_640, crossfadeSamples: 960 });

    const buses = ['engine', 'chassis', 'impact', 'world', 'ambience', 'ui'] as const;
    for (let i = 0; i < 32; i++) {
      const id = (['m', 'st', 'lo'] as const)[i % 3]!;
      graph.samples.play(id, {
        bus: buses[i % buses.length]!,
        loop: true,
        gain: 0.02,
        rate: 0.8 + (i % 7) * 0.1,
        pan: ((i % 9) - 4) / 4,
        spatial: i % 4 === 0 ? { pos: [12 + i, 1.2, -10], vel: [2, 0, -5], dRef: 12 } : undefined,
      });
    }

    // Pre-built ring of dynamic driving frames (varying walls, speed, moving camera & car)
    const base = defaultAudioFrame();
    const frames = Array.from({ length: 64 }, (_, i) => ({
      ...base,
      chassis: { ...base.chassis, speed: 30 + i * 0.7, slip: 0.3, wet: 0.6 },
      env: { ...base.env, walls: 0.1 + 0.8 * (i / 63), tunnel: 0.3, conditions: 'rain' as const },
      camera: {
        ...base.camera,
        view: 'cockpit' as const,
        pos: [i * 0.25, 2, 6 - i * 0.5] as const,
        carPos: [i * 0.25, 0.6, -i * 0.5] as const,
        carVel: [0, 0, -35] as const,
      },
    }));
    graph.setFrame(frames[0]!);

    const outL = new Float32Array(BLOCK), outR = new Float32Array(BLOCK);
    const radioL = makeSine(440, BLOCK, 0.2), radioR = makeSine(554, BLOCK, 0.2);

    // Warmup JIT thoroughly (including setFrame/setEnvironmentFrom/updateFrom/computeSpatialRaw tier-up)
    const cinemaFrames = frames.map((fr) => ({ ...fr, camera: { ...fr.camera, view: 'cinema' as const } }));
    for (let k = 0; k < 4_000; k++) {
      graph.setFrame((k & 1 ? frames : cinemaFrames)[k & 63]!);
    }
    for (let q = 0; q < 6_000; q++) {
      if (q % 6 === 0) graph.setFrame((q & 64 ? frames : cinemaFrames)[(q / 6) & 63]!);
      graph.render(outL, outR, radioL, radioR);
    }

    // 1. CPU budget for 4 s dynamic worst-case load (< 1,200 ms)
    const quanta4s = Math.ceil((4 * RATE) / BLOCK);
    const cpuBefore = process.cpuUsage();
    for (let q = 0; q < quanta4s; q++) {
      if (q % 6 === 0) graph.setFrame(frames[(q / 6) & 63]!);
      graph.render(outL, outR, radioL, radioR);
    }
    const cpuDelta = process.cpuUsage(cpuBefore);
    expect((cpuDelta.user + cpuDelta.system) / 1000).toBeLessThan(1_200);
    expect(outL.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.891)).toBe(true);
    expect(outR.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.891)).toBe(true);

    // 2. Strict Inspector HeapProfiler (counting src/audio AND all builtin child frames!) + differential env-change check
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

    const sampleQuanta = 8_000;
    // Steady render-only (no setFrame) must be ~0 B/q (catches any per-quantum subarray/object/builtin alloc)
    const steadyRes = await measureAlloc(() => {
      for (let q = 0; q < sampleQuanta; q++) graph.render(outL, outR, radioL, radioR);
    }, sampleQuanta);
    expect(steadyRes.bytesPerQ, `steady alloc sites: ${steadyRes.topSites}`).toBeLessThan(8);
    expect(steadyRes.gcCount).toBeLessThanOrEqual(1);

    // Dynamic driving (varying env/walls/camera every 6 quanta + cinema view) differential check
    const sampleQuantaDyn = 6_000;
    const dynRes = await measureAlloc(() => {
      for (let q = 0; q < sampleQuantaDyn; q++) {
        if (q % 6 === 0) graph.setFrame((q & 64 ? frames : cinemaFrames)[(q / 6) & 63]!);
        graph.render(outL, outR, radioL, radioR);
      }
    }, sampleQuantaDyn);
    expect(dynRes.bytesPerQ, `dynamic alloc sites: ${dynRes.topSites}`).toBeLessThan(12);
    expect(dynRes.bytesPerQ - steadyRes.bytesPerQ, `env-change delta (${dynRes.topSites})`).toBeLessThan(8);
    expect(dynRes.gcCount).toBeLessThanOrEqual(1);

    // 3. Denormal checks: photo mode idle + faded voice to gain 0 + silence
    graph.samples.stopAll();
    const hFade = graph.samples.play('m', { bus: 'engine', loop: true, gain: 1 });
    graph.samples.setVoiceParams(hFade, 0, 1);
    graph.setFrame({ ...base, camera: { ...base.camera, view: 'photo' } });
    const zero = new Float32Array(BLOCK);
    for (let q = 0; q < 10_000; q++) graph.render(outL, outR, zero, zero);
    expect(graph.hasSubnormalState()).toBe(false);
  });
});
