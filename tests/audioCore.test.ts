import { Session } from 'node:inspector/promises';
import { PerformanceObserver } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { OversampledSaturator, SmoothedBiquad } from '../src/audio/dsp/primitives';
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
  it('suppresses all non-harmonic aliases (including 16 kHz) below -48 dB on a 10 kHz sine', () => {
    const sat = new OversampledSaturator(2.2, 0.15);
    const n = RATE;
    const out = new Float32Array(n);
    const w = (2 * Math.PI * 10_000) / RATE;
    for (let i = 0; i < n; i++) out[i] = sat.process(Math.sin(w * i) * 0.9);
    // Use an exact multiple of 96 samples (48000 / 500) so 500 Hz bins have zero window leakage
    const steady = out.subarray(2048, 2048 + 45_600);
    const fundamental = goertzel(steady, 10_000, RATE);
    expect(fundamental).toBeGreaterThan(0.2);

    // Check every 500 Hz bin across [500, 23500] excluding 10 kHz fundamental & 20 kHz 2nd harmonic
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

    // Confirm dramatic reduction vs 1x tanh
    const naive = new Float32Array(n);
    for (let i = 0; i < n; i++) naive[i] = Math.tanh(Math.sin(w * i) * 0.9 * 2.2);
    const naiveSteady = naive.subarray(2048, 2048 + 45_600);
    const naiveFund = goertzel(naiveSteady, 10_000, RATE);
    const naiveAlias18k = 20 * Math.log10(goertzel(naiveSteady, 18_000, RATE) / naiveFund);
    expect(worstAliasDb).toBeLessThan(naiveAlias18k - 20);
  });

  it('smooths abrupt SmoothedBiquad changes with max sample step < 0.02 and flushes denormals', () => {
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

    // Denormal flush check via processBlock on long silence
    const silence = new Float32Array(BLOCK);
    for (let b = 0; b < 500; b++) {
      silence.fill(0);
      filter.processBlock(silence, BLOCK);
    }
    expect(filter.hasSubnormalState()).toBe(false);
  });
});

describe('spatialiser', () => {
  it('attenuates rear sources >= 2.5 dB at 6 kHz, produces 0.3–0.55 ms ITD at ±90°, and supports zero-alloc params + elevation cue', () => {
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

    const front6k = goertzel(frontL.subarray(2048), 6_000, RATE);
    const rear6k = goertzel(rearL.subarray(2048), 6_000, RATE);
    const rearAttenDb = 20 * Math.log10(front6k / Math.max(rear6k, 1e-12));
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
          if (v > maxVal) {
            maxVal = v;
            maxIdx = i;
          }
        }
        let num = 0;
        let den = 0;
        for (let i = Math.max(0, maxIdx - 2); i <= Math.min(buf.length - 1, maxIdx + 2); i++) {
          const w = buf[i]! * buf[i]!;
          num += i * w;
          den += w;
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

    // Overhead source gets elevation high-shelf boost at 8 kHz compared to level source at equal distance
    const levelProc = new SpatialProcessor(RATE);
    const overProc = new SpatialProcessor(RATE);
    const hiTone = makeSine(8_000, RATE / 2, 0.5);
    const lvlL = new Float32Array(hiTone.length);
    const lvlR = new Float32Array(hiTone.length);
    const ovL = new Float32Array(hiTone.length);
    const ovR = new Float32Array(hiTone.length);
    levelProc.updateFrom(listener, [0, 1.2, -20], [0, 0, 0], 20, true);
    overProc.updateFrom(listener, [0, 21.2, 0], [0, 0, 0], 20, true);
    levelProc.processBlock(hiTone, lvlL, lvlR);
    overProc.processBlock(hiTone, ovL, ovR);
    const elevDiffDb =
      20 * Math.log10(goertzel(ovL.subarray(2048), 8_000, RATE) / Math.max(goertzel(lvlL.subarray(2048), 8_000, RATE), 1e-12));
    expect(elevDiffDb).toBeGreaterThanOrEqual(1.0);

    // Reusable output struct matches allocating API
    const scratch = createMutableSpatialParams();
    computeSpatialParamsInto(listener, [0, 1.2, -50], [0, 0, 60], 10, scratch);
    const closing = computeSpatialParams({
      listener,
      sourcePos: [0, 1.2, -50],
      sourceVel: [0, 0, 60],
      dRef: 10,
    });
    expect(scratch.doppler).toBeCloseTo(closing.doppler, 6);
    expect(closing.doppler).toBeGreaterThan(1.15);
    expect(closing.doppler).toBeLessThanOrEqual(1.55);
  });
});

describe('reverb and cabin resonator', () => {
  function captureReverbIr(
    setup: (rev: SpaceReverb) => void,
    seconds: number,
  ): { left: Float32Array; right: Float32Array } {
    const rev = new SpaceReverb(RATE);
    setup(rev);
    const total = Math.ceil((seconds * RATE) / BLOCK) * BLOCK;
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    const inL = new Float32Array(BLOCK);
    const inR = new Float32Array(BLOCK);
    for (let at = 0; at < total; at += BLOCK) {
      inL.fill(0);
      inR.fill(0);
      if (at === 0) {
        inL[0] = 1;
        inR[0] = 1;
      }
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

    const erStart = Math.round(0.01 * RATE);
    const erEnd = Math.round(0.05 * RATE);
    const erDiffDb =
      20 * Math.log10(rms(cutting.left.subarray(erStart, erEnd)) / Math.max(rms(cutting.right.subarray(erStart, erEnd)), 1e-12));
    expect(erDiffDb).toBeGreaterThanOrEqual(3.0);

    const bridge = captureReverbIr((r) => r.setPreset('bridge', true), 1.5);
    expect(measureRt60(bridge.left, RATE)).toBeGreaterThanOrEqual(0.35);
    expect(measureRt60(bridge.left, RATE)).toBeLessThanOrEqual(0.55);

    const tunnel = captureReverbIr((r) => r.setPreset('tunnel', true), 3.0);
    expect(measureRt60(tunnel.left, RATE)).toBeGreaterThanOrEqual(1.6);
    expect(measureRt60(tunnel.left, RATE)).toBeLessThanOrEqual(2.1);

    const cabin = new CabinResonator(RATE);
    const cabinLen = Math.ceil((0.5 * RATE) / BLOCK) * BLOCK;
    const cabinL = new Float32Array(cabinLen);
    const cabinR = new Float32Array(cabinLen);
    const inL = new Float32Array(BLOCK);
    const inR = new Float32Array(BLOCK);
    for (let at = 0; at < cabinLen; at += BLOCK) {
      inL.fill(0);
      inR.fill(0);
      if (at === 0) {
        inL[0] = 1;
        inR[0] = 1;
      }
      cabin.processBlock(inL, inR, cabinL.subarray(at, at + BLOCK), cabinR.subarray(at, at + BLOCK));
    }
    const cabinRt = measureRt60(cabinL, RATE);
    expect(cabinRt).toBeGreaterThanOrEqual(0.06);
    expect(cabinRt).toBeLessThanOrEqual(0.13);
  });
});

describe('SoundGraph ducking, reverb, cockpit, cinema, photo, radio, and limiting', () => {
  it('ducks RadioBus 9–11 dB within 25 ms on ImpactBus (isolated via impact subtraction across frequencies)', () => {
    const duration = 0.6;
    const total = Math.ceil((duration * RATE) / BLOCK) * BLOCK;
    const radioL = makeSine(440, total, 0.2);
    const radioR = makeSine(440, total, 0.2);
    const impactStart = Math.round(0.2 * RATE);
    const impactEnd = impactStart + Math.round(0.06 * RATE);
    const winStart = impactStart + Math.round(0.025 * RATE);
    const winEnd = impactStart + Math.round(0.05 * RATE);

    for (const impactFreq of [100, 180]) {
      const ref = new OfflineRenderer(RATE).render(duration, () => defaultAudioFrame(), radioL, radioR);

      const renderImpact = (withRadio: boolean): Float32Array => {
        const renderer = new OfflineRenderer(RATE);
        let cursor = 0;
        const out = renderer.render(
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
        );
        return out.left;
      };

      const both = renderImpact(true);
      const impactOnly = renderImpact(false);
      // Subtract impactOnly to measure pure ducked RadioBus with zero frequency leakage
      const radioOnly = new Float32Array(winEnd - winStart);
      for (let i = 0; i < radioOnly.length; i++) {
        radioOnly[i] = both[winStart + i]! - impactOnly[winStart + i]!;
      }
      const refRms = rms(ref.left.subarray(winStart, winEnd));
      const duckedRms = rms(radioOnly);
      const duckDb = 20 * Math.log10(refRms / Math.max(duckedRms, 1e-12));
      expect(duckDb).toBeGreaterThanOrEqual(9.0);
      expect(duckDb).toBeLessThanOrEqual(11.0);
    }
  });

  it('exercises graph-level reverb, all sidechain ducking paths, tunnel ambience duck, and mono radio', () => {
    // 1. Graph-level reverb tail: tunnel vs open on an engine impulse
    const measureTail = (tunnel: number): number => {
      const g = new SoundGraph(RATE);
      g.setFrame({ ...defaultAudioFrame(), env: { ...defaultAudioFrame().env, tunnel } });
      const res = renderBlocks(g, 200, (graph, b) => {
        if (b === 5) {
          const imp = new Float32Array(BLOCK);
          imp[0] = 0.8;
          graph.injectBus('engine', imp, imp);
        }
      });
      return rms(res.left.subarray(Math.round(0.2 * RATE), Math.round(0.5 * RATE)));
    };
    const tunnelVsOpenDb = 20 * Math.log10(measureTail(1) / Math.max(measureTail(0), 1e-12));
    expect(tunnelVsOpenDb).toBeGreaterThanOrEqual(10.0);

    // Helper: measure steady bus level with vs without a ducker trigger (subtracting trigger alone)
    const measureBusDuckDb = (
      bus: BusId,
      setupTrigger: (g: SoundGraph, b: number) => void,
      blocks = 220,
      radioTone = false,
    ): number => {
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
          radioTone && withTarget
            ? (b) => {
                const t = makeSine(440, BLOCK, 0.15, b * BLOCK);
                return [t, t];
              }
            : undefined,
        );
        return res.left.subarray(blocks * BLOCK - 4800);
      };
      const ref = runPass(true, false);
      const trigOnly = runPass(false, true);
      const both = runPass(true, true);
      const isolated = new Float32Array(ref.length);
      for (let i = 0; i < ref.length; i++) isolated[i] = both[i]! - trigOnly[i]!;
      return 20 * Math.log10(rms(ref) / Math.max(rms(isolated), 1e-12));
    };

    // Impact -> Engine (~4 dB) and Ambience (~8 dB)
    const impTrig = (g: SoundGraph, b: number) => {
      const x = makeSine(100, BLOCK, 0.45, b * BLOCK);
      g.injectBus('impact', x, x);
    };
    const impEngDb = measureBusDuckDb('engine', impTrig, 160);
    const impAmbDb = measureBusDuckDb('ambience', impTrig, 160);
    expect(impEngDb).toBeGreaterThanOrEqual(3.0);
    expect(impEngDb).toBeLessThanOrEqual(5.0);
    expect(impAmbDb).toBeGreaterThanOrEqual(7.0);
    expect(impAmbDb).toBeLessThanOrEqual(9.0);

    // Police siren proximity -> Radio (~6 dB) and Ambience (~4 dB)
    const sirenTrig = (g: SoundGraph, b: number) => {
      if (b === 0) {
        g.setPolice({
          units: [{ id: 1, pos: [0, 1.2, -5], vel: [0, 0, 0], siren: 'wail' }],
          helicopter: null,
        });
      }
    };
    const sirRadDb = measureBusDuckDb('radio', sirenTrig, 240, true);
    const sirAmbDb = measureBusDuckDb('ambience', sirenTrig, 240);
    expect(sirRadDb).toBeGreaterThanOrEqual(5.0);
    expect(sirRadDb).toBeLessThanOrEqual(7.0);
    expect(sirAmbDb).toBeGreaterThanOrEqual(3.0);
    expect(sirAmbDb).toBeLessThanOrEqual(5.0);

    // UiCueBus -> Radio (~6 dB) and Engine (~2.5 dB)
    const uiTrig = (g: SoundGraph, b: number) => {
      const x = makeSine(1_200, BLOCK, 0.12, b * BLOCK);
      g.injectBus('ui', x, x);
    };
    const uiRadDb = measureBusDuckDb('radio', uiTrig, 200, true);
    const uiEngDb = measureBusDuckDb('engine', uiTrig, 200);
    expect(uiRadDb).toBeGreaterThanOrEqual(5.0);
    expect(uiRadDb).toBeLessThanOrEqual(7.0);
    expect(uiEngDb).toBeGreaterThanOrEqual(1.8);
    expect(uiEngDb).toBeLessThanOrEqual(3.2);

    // High speed (90 m/s) -> Ambience (~14 dB)
    const speedTrig = (g: SoundGraph, b: number) => {
      if (b === 0) g.setFrame({ ...defaultAudioFrame(), chassis: { ...defaultAudioFrame().chassis, speed: 90 } });
    };
    const speedAmbDb = measureBusDuckDb('ambience', speedTrig, 280);
    expect(speedAmbDb).toBeGreaterThanOrEqual(12.0);
    expect(speedAmbDb).toBeLessThanOrEqual(15.5);

    // Tunnel -> Ambience (-18 dB)
    const tunnelTrig = (g: SoundGraph, b: number) => {
      if (b === 0) g.setFrame({ ...defaultAudioFrame(), env: { ...defaultAudioFrame().env, tunnel: 1 } });
    };
    const tunnelAmbDb = measureBusDuckDb('ambience', tunnelTrig, 200);
    expect(tunnelAmbDb).toBeGreaterThanOrEqual(15.0);

    // Left-only mono radio input produces stereo output
    const monoGraph = new SoundGraph(RATE);
    const monoOut = renderBlocks(monoGraph, 40, undefined, (b) => [makeSine(440, BLOCK, 0.3, b * BLOCK), undefined]);
    expect(rms(monoOut.left.subarray(1024))).toBeGreaterThan(0.1);
    expect(rms(monoOut.right.subarray(1024))).toBeGreaterThan(0.1);

    // Short injectBus (< 128 samples) does not leak stale tail
    const injGraph = new SoundGraph(RATE);
    const full = new Float32Array(BLOCK).fill(0.5);
    const short = new Float32Array(16).fill(0.2);
    const oL = new Float32Array(BLOCK);
    const oR = new Float32Array(BLOCK);
    injGraph.injectBus('ui', full, full);
    injGraph.render(oL, oR);
    injGraph.injectBus('ui', short, short);
    injGraph.render(oL, oR);
    // Samples 64..127 (well past 8-sample limiter lookahead) must be 0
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

    // Closed gt3 cockpit isolates 4 kHz strongly on BOTH world and engine
    const eng4kDb = 20 * Math.log10(levelFor('gt3', 'cockpit', 'engine', 4_000) / levelFor('gt3', 'chase', 'engine', 4_000));
    const wrd4kDb = 20 * Math.log10(levelFor('gt3', 'cockpit', 'world', 4_000) / levelFor('gt3', 'chase', 'world', 4_000));
    expect(eng4kDb).toBeLessThanOrEqual(-18.0);
    expect(wrd4kDb).toBeLessThanOrEqual(-18.0);

    // Firewall bass boosts engine at 100 Hz (+2..+6 dB over chase) without boosting world at 100 Hz
    const eng100Db = 20 * Math.log10(levelFor('gt3', 'cockpit', 'engine', 100) / levelFor('gt3', 'chase', 'engine', 100));
    const wrd100Db = 20 * Math.log10(levelFor('gt3', 'cockpit', 'world', 100) / levelFor('gt3', 'chase', 'world', 100));
    expect(eng100Db).toBeGreaterThanOrEqual(2.0);
    expect(eng100Db).toBeLessThanOrEqual(6.0);
    expect(wrd100Db).toBeLessThanOrEqual(-5.0);

    // Open-top vanquish cockpit passes >= 6 dB more 4 kHz than closed gt3 cockpit
    const vanq4k = levelFor('vanquish', 'cockpit', 'engine', 4_000);
    const gt34k = levelFor('gt3', 'cockpit', 'engine', 4_000);
    expect(20 * Math.log10(vanq4k / gt34k)).toBeGreaterThanOrEqual(6.0);

    // CabinResonator contributes measurable short-tail resonance in gt3 cockpit vs open chase
    const cabinTail = (view: 'chase' | 'cockpit'): number => {
      const g = new SoundGraph(RATE);
      g.setCar('gt3');
      g.setFrame({ ...defaultAudioFrame(), camera: { ...defaultAudioFrame().camera, view, cut: true } });
      const res = renderBlocks(g, 80, (graph, b) => {
        if (b === 4) {
          const imp = new Float32Array(BLOCK);
          imp[0] = 0.8;
          graph.injectBus('engine', imp, imp);
        }
      });
      return rms(res.left.subarray(4 * BLOCK + 400, 4 * BLOCK + 2400));
    };
    expect(cabinTail('cockpit')).toBeGreaterThan(cabinTail('chase') * 1.4);
  });

  it('exposes listener velocity, cinema engine spatialisation, radio cockpit/exterior EQ, and photo dimming', () => {
    const g = new SoundGraph(RATE);
    const base = defaultAudioFrame();
    g.setFrame({ ...base, dt: 0.05, camera: { ...base.camera, pos: [0, 2, 0], cut: true } });
    g.setFrame({ ...base, dt: 0.05, camera: { ...base.camera, pos: [0, 2, -2], cut: false } });
    const listener = g.getListenerState();
    expect(listener.vel[2]).toBeCloseTo(-40, 2);

    // Cinema view applies distance/pan/Doppler to EngineBus
    const cinemaFar = new SoundGraph(RATE);
    cinemaFar.setFrame({
      ...base,
      camera: {
        ...base.camera,
        view: 'cinema',
        pos: [0, 2, 0],
        fwd: [0, 0, -1],
        right: [1, 0, 0],
        carPos: [30, 1, -20],
        carVel: [0, 0, 50],
        cut: true,
      },
    });
    expect(cinemaFar.getCinemaDoppler()).toBeGreaterThan(1.05);
    const cRes = renderBlocks(cinemaFar, 80, (graph, b) => {
      const s = makeSine(400, BLOCK, 0.3, b * BLOCK);
      graph.injectBus('engine', s, s);
    });
    // Car is to the right (+30 m) -> right channel louder than left
    expect(rms(cRes.right.subarray(-2400))).toBeGreaterThan(rms(cRes.left.subarray(-2400)) * 1.5);

    // RadioBus is brighter in cockpit than exterior chase at 8 kHz
    const radioLevel = (view: 'cockpit' | 'chase'): number => {
      const rg = new SoundGraph(RATE);
      rg.setFrame({ ...base, camera: { ...base.camera, view, cut: true } });
      const res = renderBlocks(rg, 80, undefined, (b) => {
        const t = makeSine(8_000, BLOCK, 0.25, b * BLOCK);
        return [t, t];
      });
      return rms(res.left.subarray(-2400));
    };
    expect(20 * Math.log10(radioLevel('cockpit') / radioLevel('chase'))).toBeGreaterThanOrEqual(3.0);

    // Photo mode mutes dynamic engine, dims ambience and radio, keeps UI shutter dry
    const pg = new SoundGraph(RATE);
    pg.setFrame({ ...base, camera: { ...base.camera, view: 'photo' } });
    const pEng = renderBlocks(pg, 160, (graph, b) => {
      const s = makeSine(300, BLOCK, 0.3, b * BLOCK);
      graph.injectBus('engine', s, s);
    });
    expect(rms(pEng.left.subarray(-2400))).toBeLessThan(1e-3);
    const pUi = renderBlocks(pg, 60, (graph, b) => {
      const s = makeSine(1_000, BLOCK, 0.2, b * BLOCK);
      graph.injectBus('ui', s, s);
    });
    expect(rms(pUi.left.subarray(-2400))).toBeGreaterThan(0.1);
  });

  it('caps +12 dB overload (including 12 kHz @ 45° inter-sample peak) to <= -1.0 dBTP under independent 8x sinc measurement', () => {
    for (const [freqHz, phase] of [
      [12_000, Math.PI / 4],
      [11_025, 0.3],
      [15_000, 0.7],
      [1_000, 0],
    ] as const) {
      const limiter = new TruePeakLimiter(RATE);
      const n = 9_600;
      const inL = makeSine(freqHz, n, 4.0, 0, phase);
      const inR = makeSine(freqHz, n, 4.0, 0, phase + 0.2);
      inL[4000] = 4.0;
      inR[4000] = -4.0;
      const outL = new Float32Array(n);
      const outR = new Float32Array(n);
      for (let at = 0; at < n; at += BLOCK) {
        limiter.processBlock(
          inL.subarray(at, at + BLOCK),
          inR.subarray(at, at + BLOCK),
          outL.subarray(at, at + BLOCK),
          outR.subarray(at, at + BLOCK),
        );
      }
      expect(peak(outL)).toBeLessThanOrEqual(0.891);
      expect(peak(outR)).toBeLessThanOrEqual(0.891);
      // Independent 8x Hann-windowed sinc true-peak measurement must stay <= -1.0 dBTP (0.8913)
      const tpL = truePeak8x(outL.subarray(2000, 8000));
      const tpR = truePeak8x(outR.subarray(2000, 8000));
      expect(dbfs(tpL)).toBeLessThanOrEqual(-1.0);
      expect(dbfs(tpR)).toBeLessThanOrEqual(-1.0);
      expect(outL.every((v) => Number.isFinite(v))).toBe(true);
    }

    // End-to-end through SoundGraph
    const graph = new SoundGraph(RATE);
    const gOutL = new Float32Array(BLOCK);
    const gOutR = new Float32Array(BLOCK);
    const hot = makeSine(12_000, BLOCK, 4.0, 0, Math.PI / 4);
    for (let q = 0; q < 20; q++) {
      graph.injectBus('impact', hot, hot);
      graph.render(gOutL, gOutR);
      expect(peak(gOutL)).toBeLessThanOrEqual(0.891);
      expect(peak(gOutR)).toBeLessThanOrEqual(0.891);
    }
  });

  it('recovers cleanly from NaN / Infinity poisoning in buses, frames, and sample voices', () => {
    const poisons: Array<[string, (g: SoundGraph) => void]> = [
      [
        'NaN sample on engine bus',
        (g) => {
          const x = new Float32Array(BLOCK);
          x[0] = Number.NaN;
          x[1] = Number.POSITIVE_INFINITY;
          g.injectBus('engine', x, x);
          g.render(new Float32Array(BLOCK), new Float32Array(BLOCK));
        },
      ],
      [
        'NaN env.walls & tunnel',
        (g) => {
          const base = defaultAudioFrame();
          g.setFrame({ ...base, env: { ...base.env, walls: Number.NaN, tunnel: Number.POSITIVE_INFINITY } });
          g.render(new Float32Array(BLOCK), new Float32Array(BLOCK));
          g.setFrame(base);
        },
      ],
      [
        'NaN chassis.speed & camera.pos',
        (g) => {
          const base = defaultAudioFrame();
          g.setFrame({
            ...base,
            chassis: { ...base.chassis, speed: Number.NaN },
            camera: { ...base.camera, pos: [Number.NaN, 2, 0] },
          });
          g.render(new Float32Array(BLOCK), new Float32Array(BLOCK));
          g.setFrame(base);
        },
      ],
    ];

    for (const [, poison] of poisons) {
      const g = new SoundGraph(RATE);
      poison(g);
      const uiRes = renderBlocks(g, 60, (graph, b) => {
        const s = makeSine(1_000, BLOCK, 0.3, b * BLOCK);
        graph.injectBus('ui', s, s);
      });
      const ambRes = renderBlocks(g, 60, (graph, b) => {
        const s = makeSine(500, BLOCK, 0.3, b * BLOCK);
        graph.injectBus('ambience', s, s);
      });
      expect(uiRes.left.every((v) => Number.isFinite(v))).toBe(true);
      expect(ambRes.left.every((v) => Number.isFinite(v))).toBe(true);
      expect(rms(uiRes.left.subarray(-2400))).toBeGreaterThan(0.15);
      expect(rms(ambRes.left.subarray(-2400))).toBeGreaterThan(0.15);
    }

    // NaN voice options in SamplePlayer
    const p = new SamplePlayer(RATE);
    p.loadSample({
      id: 'tone',
      sampleRate: RATE,
      channels: 1,
      left: makeInt16Sine(440, 4800, 0.5),
      loopStart: 480,
      loopEnd: 4320,
    });
    const h = p.play('tone', { bus: 'engine', loop: true, rate: Number.NaN, gain: Number.NaN, pan: Number.NaN });
    expect(h).toBeGreaterThanOrEqual(0);
    const l = new Float32Array(BLOCK);
    const r = new Float32Array(BLOCK);
    p.renderVoiceTo(h, l, r);
    expect(l.every((v) => Number.isFinite(v))).toBe(true);
    expect(r.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('encodes/decodes WAV to Int16, measures LUFS accurately, and distinguishes clean vs phase-flipped loop seams', () => {
    const amp = Math.pow(10, -18 / 20);
    const toneL = makeSine(1_000, RATE * 2, amp);
    const toneR = makeSine(1_000, RATE * 2, amp);
    const lufs = integratedLufs(toneL, toneR, RATE);
    expect(lufs).toBeGreaterThan(-19.0);
    expect(lufs).toBeLessThan(-17.0);

    // WAV round-trip via decodeWavToInt16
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

    // Loop seam metric: perfect 1 kHz periodic loop passes <= -50 dBFS; phase-flipped fails (> -25 dBFS)
    const perfect = makeSine(1_000, 4800, 0.5);
    expect(measureLoopSeamDbfs(perfect, 480, 4320)).toBeLessThanOrEqual(-50);
    const flipped = makeSine(1_000, 4800, 0.5);
    for (let i = 2400; i < 4800; i++) flipped[i] = -flipped[i]!;
    expect(measureLoopSeamDbfs(flipped, 480, 4320)).toBeGreaterThan(-25);
  });
});

describe('SamplePlayer (generation handles, protected loops, click-free fades, spatial, eviction)', () => {
  it('uses generation-tagged handles, protects higher-priority loops, avoids clicks, supports spatial voices, and evicts per car', () => {
    const player = new SamplePlayer(RATE);
    expect(player.play('does_not_exist', { bus: 'ui' })).toBe(-1);

    const dcBuf = new Int16Array(4800).fill(16_000);
    const shortBuf = new Int16Array(64).fill(16_000);
    player.loadSample({ id: 'short', sampleRate: RATE, channels: 1, left: shortBuf, loopStart: 0, loopEnd: 63 });
    player.loadSample({
      id: 'dc_loop',
      sampleRate: RATE,
      channels: 1,
      left: dcBuf,
      loopStart: 480,
      loopEnd: 4320,
      crossfadeSamples: 480,
    });

    // Generation-tagged handles: stale stopVoice cannot stop a reuser
    const hA = player.play('short', { bus: 'ui' });
    expect(player.isPlaying(hA)).toBe(true);
    player.renderVoiceTo(hA, new Float32Array(BLOCK), new Float32Array(BLOCK));
    expect(player.isPlaying(hA)).toBe(false);
    const hB = player.play('dc_loop', { bus: 'engine', loop: true });
    expect(hB).not.toBe(hA);
    player.stopVoice(hA); // stale handle -> no-op
    expect(player.isPlaying(hB)).toBe(true);
    player.stopAll();

    // Protected loop priority: when 32 loops occupy the pool, a lower-priority one-shot does NOT steal them
    const loopHandles: number[] = [];
    for (let i = 0; i < 32; i++) {
      const h = player.play('dc_loop', { bus: 'engine', loop: true, gain: 0.02 });
      expect(h).toBeGreaterThanOrEqual(0);
      loopHandles.push(h);
    }
    expect(player.activeVoiceCount()).toBe(32);
    const rejected = player.play('short', { bus: 'ui' });
    expect(rejected).toBe(-1);
    expect(player.isPlaying(loopHandles[0]!)).toBe(true);
    player.stopAll();

    // Click-free onset fade-in, pan smoothing, setVoiceParams preserving pan, and soft release on stopVoice
    const v = player.play('dc_loop', { bus: 'engine', loop: true, gain: 1, pan: -1 });
    const l1 = new Float32Array(BLOCK);
    const r1 = new Float32Array(BLOCK);
    player.renderVoiceTo(v, l1, r1);
    // Onset starts near 0 (faded in) instead of clicking straight to 0.48
    expect(Math.abs(l1[0]!)).toBeLessThan(0.05);

    // Let fade-in settle
    for (let k = 0; k < 4; k++) {
      l1.fill(0);
      r1.fill(0);
      player.renderVoiceTo(v, l1, r1);
    }
    const lastL = l1[BLOCK - 1]!;
    // Calling setVoiceParams without pan preserves pan = -1 (left loud, right quiet)
    player.setVoiceParams(v, 1, 1);
    l1.fill(0);
    r1.fill(0);
    player.renderVoiceTo(v, l1, r1);
    expect(l1[BLOCK - 1]!).toBeGreaterThan(r1[BLOCK - 1]! * 3);

    // Abrupt pan flip -1 -> +1 smooths across samples instead of jumping in 1 sample
    const prevL = l1[BLOCK - 1]!;
    player.setVoiceParams(v, 1, 1, 1);
    l1.fill(0);
    r1.fill(0);
    player.renderVoiceTo(v, l1, r1);
    expect(Math.abs(l1[0]! - prevL)).toBeLessThan(0.05);

    // Soft release on stopVoice: first sample after stop continues smoothly from last sample
    const preStopL = l1[BLOCK - 1]!;
    const preStopR = r1[BLOCK - 1]!;
    player.stopVoice(v);
    expect(player.isPlaying(v)).toBe(false);
    const relL = new Float32Array(BLOCK);
    const relR = new Float32Array(BLOCK);
    player.renderVoiceTo(v, relL, relR);
    expect(Math.abs(relL[0]! - preStopL)).toBeLessThan(0.05);
    expect(Math.abs(relR[0]! - preStopR)).toBeLessThan(0.05);
    // Suppress unused warning
    void lastL;
    player.stopAll();

    // Seamless crossfaded loop on phase-mismatched 200 Hz sine (seam <= -50 dBFS)
    const rawLoop = makeInt16Sine(200, 12_000, 0.5);
    const sharedSample: LoadedSample = {
      id: 'shared_bed',
      sampleRate: RATE,
      channels: 1,
      left: rawLoop,
      loopStart: 1_920,
      loopEnd: 11_920,
      crossfadeSamples: 1_920,
    };
    player.loadSample(sharedSample);
    const vLoop = player.play('shared_bed', { bus: 'ambience', loop: true, gain: 1 });
    const outL = new Float32Array(24_000);
    const outR = new Float32Array(24_000);
    for (let at = 0; at < outL.length; at += BLOCK) {
      player.renderVoiceTo(vLoop, outL.subarray(at, at + BLOCK), outR.subarray(at, at + BLOCK));
    }
    let maxClick = 0;
    for (let i = 2000; i < outL.length - 2; i++) {
      const d2 = Math.abs(outL[i + 1]! - 2 * outL[i]! + outL[i - 1]!);
      if (d2 > maxClick) maxClick = d2;
    }
    expect(dbfs(maxClick)).toBeLessThanOrEqual(-50);
    player.stopAll();

    // Spatialised sample voice updates pan & gain from listener
    const listener = {
      pos: [0, 1.2, 0] as const,
      vel: [0, 0, 0] as const,
      fwd: [0, 0, -1] as const,
      right: [1, 0, 0] as const,
    };
    const vSpat = player.play('dc_loop', {
      bus: 'world',
      loop: true,
      gain: 1,
      spatial: { pos: [20, 1.2, 0], dRef: 10 },
    });
    player.updateSpatial(listener);
    const spL = new Float32Array(512);
    const spR = new Float32Array(512);
    for (let at = 0; at < 512; at += BLOCK) {
      player.renderVoiceTo(vSpat, spL.subarray(at, at + BLOCK), spR.subarray(at, at + BLOCK));
    }
    expect(rms(spR.subarray(256))).toBeGreaterThan(rms(spL.subarray(256)) * 2);
    player.stopAll();

    // Per-car eviction frees exact decoded bytes and stops car voices cleanly
    const gt3Band1: LoadedSample = {
      id: 'gt3_on_1',
      sampleRate: RATE,
      channels: 1,
      left: makeInt16Sine(150, 8_000, 0.5),
      loopStart: 960,
      loopEnd: 7_500,
      crossfadeSamples: 960,
      car: 'gt3',
      rpm: 2000,
      load: 'on',
    };
    const jeskoBand1: LoadedSample = {
      id: 'jesko_on_1',
      sampleRate: RATE,
      channels: 1,
      left: makeInt16Sine(266, 8_000, 0.5),
      loopStart: 960,
      loopEnd: 7_500,
      crossfadeSamples: 960,
      car: 'jesko',
      rpm: 4000,
      load: 'on',
    };
    player.loadSample(gt3Band1);
    player.loadSample(jeskoBand1);
    const totalBefore = player.getDecodedBytes();
    player.play('gt3_on_1', { bus: 'engine', loop: true, gain: 0.5 });
    player.play('jesko_on_1', { bus: 'engine', loop: true, gain: 0.5 });
    expect(player.activeVoiceCount()).toBe(2);
    const evicted = player.unloadCar('gt3');
    expect(evicted).toBe(gt3Band1.left.byteLength);
    expect(player.getDecodedBytes()).toBe(totalBefore - gt3Band1.left.byteLength);
    expect(player.activeVoiceCount()).toBe(1);
    expect(player.getSamplesForCar('gt3').length).toBe(0);
    expect(player.getSamplesForCar('jesko').length).toBe(1);
    expect(player.play('gt3_on_1', { bus: 'engine' })).toBe(-1);
  });
});

describe('SoundGraph CPU, zero-allocation steady state, and denormal safety', () => {
  it('renders 4 s worst-case full load in < 1,200 ms CPU with near-zero HeapProfiler allocations and zero denormals', async () => {
    const graph = new SoundGraph(RATE);
    const loopBuf = makeInt16Sine(220, 9_600, 0.25);
    graph.samples.loadSample({
      id: 'stress_loop',
      sampleRate: RATE,
      channels: 1,
      left: loopBuf,
      loopStart: 960,
      loopEnd: 8_640,
      crossfadeSamples: 960,
      car: 'p1',
      rpm: 4000,
      load: 'on',
    });

    const buses = ['engine', 'chassis', 'impact', 'world', 'ambience', 'ui'] as const;
    for (let i = 0; i < 32; i++) {
      graph.samples.play('stress_loop', {
        bus: buses[i % buses.length]!,
        loop: true,
        gain: 0.02,
        rate: 0.8 + (i % 7) * 0.1,
        pan: ((i % 9) - 4) / 4,
      });
    }

    const outL = new Float32Array(BLOCK);
    const outR = new Float32Array(BLOCK);
    const radioL = makeSine(440, BLOCK, 0.2);
    const radioR = makeSine(554, BLOCK, 0.2);

    const frame = {
      ...defaultAudioFrame(),
      env: { walls: 0.7, bridge: false, tunnel: 0.4, town: 0.2, conditions: 'rain' as const, seaPan: 0.8 },
      camera: { ...defaultAudioFrame().camera, view: 'cockpit' as const },
      chassis: { ...defaultAudioFrame().chassis, speed: 55, slip: 0.4, wet: 0.8 },
    };
    graph.setFrame(frame);

    // Warmup JIT thoroughly
    for (let q = 0; q < 5_000; q++) {
      if (q % 6 === 0) graph.setFrame(frame);
      graph.render(outL, outR, radioL, radioR);
    }

    // 1. CPU budget for 4 s worst-case full load (< 1,200 ms)
    const quanta4s = Math.ceil((4 * RATE) / BLOCK); // 1,500 quanta
    const cpuBefore = process.cpuUsage();
    for (let q = 0; q < quanta4s; q++) {
      if (q % 6 === 0) graph.setFrame(frame);
      graph.render(outL, outR, radioL, radioR);
    }
    const cpuDelta = process.cpuUsage(cpuBefore);
    const totalCpuMs = (cpuDelta.user + cpuDelta.system) / 1000;
    expect(totalCpuMs).toBeLessThan(1_200);
    expect(outL.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.891)).toBe(true);
    expect(outR.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.891)).toBe(true);

    // 2. Real steady-state allocation check via Inspector HeapProfiler (minor + major GC included) + GC observer
    let gcCount = 0;
    const obs = new PerformanceObserver((list) => {
      gcCount += list.getEntries().length;
    });
    obs.observe({ entryTypes: ['gc'] });

    const session = new Session();
    session.connect();
    await session.post('HeapProfiler.enable');
    await session.post('HeapProfiler.startSampling', {
      samplingInterval: 256,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    } as Record<string, unknown>);

    const sampleQuanta = 10_000;
    for (let q = 0; q < sampleQuanta; q++) {
      if (q % 6 === 0) graph.setFrame(frame);
      graph.render(outL, outR, radioL, radioR);
    }

    const { profile } = (await session.post('HeapProfiler.stopSampling')) as {
      profile: { head: { callFrame: { url: string; functionName: string }; selfSize?: number; children?: unknown[] } };
    };
    session.disconnect();
    obs.disconnect();

    let audioAllocBytes = 0;
    const bySite = new Map<string, number>();
    const walk = (node: { callFrame: { url: string; functionName: string; lineNumber?: number }; selfSize?: number; children?: unknown[] }): void => {
      if (/src\/audio/.test(node.callFrame.url) && node.selfSize) {
        audioAllocBytes += node.selfSize;
        const k = `${node.callFrame.functionName}@${node.callFrame.url.split('/src/')[1]}:${(node.callFrame.lineNumber ?? 0) + 1}`;
        bySite.set(k, (bySite.get(k) ?? 0) + node.selfSize);
      }
      if (node.children) {
        for (const child of node.children) walk(child as typeof node);
      }
    };
    walk(profile.head);

    const bytesPerQuantum = audioAllocBytes / sampleQuanta;
    const topSites = [...bySite]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => `${k}=${(v / sampleQuanta).toFixed(1)}B/q`)
      .join(', ');
    expect(bytesPerQuantum, `alloc sites: ${topSites}`).toBeLessThan(64);
    expect(gcCount).toBeLessThanOrEqual(2);

    // 3. Denormal check after long silence in cockpit
    graph.samples.stopAll();
    const zero = new Float32Array(BLOCK);
    for (let q = 0; q < 8_000; q++) graph.render(outL, outR, zero, zero);
    expect(graph.hasSubnormalState()).toBe(false);
  });
});
