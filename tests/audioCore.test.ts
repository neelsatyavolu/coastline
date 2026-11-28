import { describe, expect, it } from 'vitest';
import { OversampledSaturator, SmoothedBiquad } from '../src/audio/dsp/primitives';
import { CabinResonator, SpaceReverb } from '../src/audio/dsp/reverb';
import { computeSpatialParams, SpatialProcessor } from '../src/audio/dsp/spatial';
import { SoundGraph, TruePeakLimiter } from '../src/audio/mixer/graph';
import {
  dbfs,
  encodeWav16,
  goertzel,
  integratedLufs,
  measureRt60,
  OfflineRenderer,
  peak,
  rms,
  truePeak2x,
} from '../src/audio/offline';
import { SamplePlayer } from '../src/audio/samples/player';
import { defaultAudioFrame, type LoadedSample } from '../src/audio/types';

const RATE = 48_000;
const BLOCK = 128;

function makeSine(freqHz: number, length: number, amp = 1, sampleRate = RATE): Float32Array {
  const out = new Float32Array(length);
  const w = (2 * Math.PI * freqHz) / sampleRate;
  for (let i = 0; i < length; i++) out[i] = Math.sin(w * i) * amp;
  return out;
}

function makeInt16Sine(freqHz: number, length: number, amp = 0.7, sampleRate = RATE): Int16Array {
  const out = new Int16Array(length);
  const w = (2 * Math.PI * freqHz) / sampleRate;
  for (let i = 0; i < length; i++) out[i] = Math.round(Math.sin(w * i) * amp * 32767);
  return out;
}

describe('audio core DSP primitives', () => {
  it('suppresses aliasing below -48 dB on a 10 kHz sine in OversampledSaturator', () => {
    const sat = new OversampledSaturator(2.2, 0.15);
    const n = RATE; // 1 second
    const out = new Float32Array(n);
    const w = (2 * Math.PI * 10_000) / RATE;
    for (let i = 0; i < n; i++) {
      out[i] = sat.process(Math.sin(w * i) * 0.9);
    }
    const steady = out.subarray(2048);
    const fundamental = goertzel(steady, 10_000, RATE);
    expect(fundamental).toBeGreaterThan(0.2);

    // Aliased harmonics of 10 kHz at 48 kHz: 30->18k, 50->2k, 70->22k, 90->6k, 110->14k, 130->10k(in-phase)
    const aliasFreqs = [2_000, 6_000, 14_000, 18_000, 22_000];
    let worstAliasDb = -Infinity;
    let aliasEnergy = 0;
    for (const f of aliasFreqs) {
      const mag = goertzel(steady, f, RATE);
      aliasEnergy += mag * mag;
      const db = 20 * Math.log10(Math.max(mag, 1e-12) / fundamental);
      if (db > worstAliasDb) worstAliasDb = db;
    }
    const totalAliasDb = 20 * Math.log10(Math.sqrt(Math.max(aliasEnergy, 1e-24)) / fundamental);
    expect(worstAliasDb).toBeLessThan(-48);
    expect(totalAliasDb).toBeLessThan(-48);

    // Compare against 1x tanh to confirm oversampling genuinely helps
    const naive = new Float32Array(n);
    for (let i = 0; i < n; i++) naive[i] = Math.tanh(Math.sin(w * i) * 0.9 * 2.2);
    const naiveFund = goertzel(naive.subarray(2048), 10_000, RATE);
    const naiveAlias18k = 20 * Math.log10(goertzel(naive.subarray(2048), 18_000, RATE) / naiveFund);
    expect(worstAliasDb).toBeLessThan(naiveAlias18k - 20);
  });

  it('smooths abrupt SmoothedBiquad changes with max sample step < 0.02', () => {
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
  });
});

describe('spatialiser', () => {
  it('attenuates rear sources by >= 2.5 dB at 6 kHz and produces 0.3–0.55 ms ITD at ±90°', () => {
    const listener = {
      pos: [0, 1.2, 0] as const,
      vel: [0, 0, 0] as const,
      fwd: [0, 0, -1] as const,
      right: [1, 0, 0] as const,
    };

    // Front vs rear 6 kHz attenuation
    const frontProc = new SpatialProcessor(RATE);
    const rearProc = new SpatialProcessor(RATE);
    const tone = makeSine(6_000, RATE / 2, 0.5);
    const frontL = new Float32Array(tone.length);
    const frontR = new Float32Array(tone.length);
    const rearL = new Float32Array(tone.length);
    const rearR = new Float32Array(tone.length);

    frontProc.update({
      listener,
      sourcePos: [0, 1.2, -10],
      sourceVel: [0, 0, 0],
      dRef: 10,
      snap: true,
    });
    rearProc.update({
      listener,
      sourcePos: [0, 1.2, 10],
      sourceVel: [0, 0, 0],
      dRef: 10,
      snap: true,
    });

    frontProc.processBlock(tone, frontL, frontR);
    rearProc.processBlock(tone, rearL, rearR);

    const front6k = goertzel(frontL.subarray(2048), 6_000, RATE);
    const rear6k = goertzel(rearL.subarray(2048), 6_000, RATE);
    const rearAttenDb = 20 * Math.log10(front6k / Math.max(rear6k, 1e-12));
    expect(rearAttenDb).toBeGreaterThanOrEqual(2.5);

    // ITD at +90° (right) and -90° (left)
    const measureItdMs = (xPos: number): number => {
      const proc = new SpatialProcessor(RATE);
      proc.update({
        listener,
        sourcePos: [xPos, 1.2, 0],
        sourceVel: [0, 0, 0],
        dRef: 10,
        snap: true,
      });
      const impulse = new Float32Array(256);
      impulse[32] = 1;
      const outL = new Float32Array(256);
      const outR = new Float32Array(256);
      proc.processBlock(impulse, outL, outR);

      // Peak centroid index for sub-sample arrival time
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
      const tL = arrival(outL);
      const tR = arrival(outR);
      return ((tL - tR) / RATE) * 1000;
    };

    const rightItdMs = measureItdMs(10); // Right source -> left ear delayed -> tL - tR > 0
    const leftItdMs = measureItdMs(-10); // Left source -> right ear delayed -> tL - tR < 0
    expect(rightItdMs).toBeGreaterThanOrEqual(0.3);
    expect(rightItdMs).toBeLessThanOrEqual(0.55);
    expect(-leftItdMs).toBeGreaterThanOrEqual(0.3);
    expect(-leftItdMs).toBeLessThanOrEqual(0.55);

    // Clamped Doppler check
    const closing = computeSpatialParams({
      listener,
      sourcePos: [0, 1.2, -50],
      sourceVel: [0, 0, 60],
      dRef: 10,
    });
    const receding = computeSpatialParams({
      listener,
      sourcePos: [0, 1.2, -50],
      sourceVel: [0, 0, -60],
      dRef: 10,
    });
    expect(closing.doppler).toBeGreaterThan(1.15);
    expect(closing.doppler).toBeLessThanOrEqual(1.55);
    expect(receding.doppler).toBeLessThan(0.88);
    expect(receding.doppler).toBeGreaterThanOrEqual(0.65);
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

  it('meets Schroeder RT60 targets for open, cutting, bridge, tunnel, and cabin presets', () => {
    const open = captureReverbIr((r) => r.setPreset('open', true), 1.0);
    expect(measureRt60(open.left, RATE)).toBeGreaterThanOrEqual(0.18);
    expect(measureRt60(open.left, RATE)).toBeLessThanOrEqual(0.28);

    const cutting = captureReverbIr((r) => r.setPreset('cutting', true), 1.5);
    const cuttingRt = measureRt60(cutting.left, RATE);
    expect(cuttingRt).toBeGreaterThanOrEqual(0.45);
    expect(cuttingRt).toBeLessThanOrEqual(0.68);

    // Cutting left early reflections >= 3 dB over right (10–50 ms window)
    const erStart = Math.round(0.01 * RATE);
    const erEnd = Math.round(0.05 * RATE);
    const leftEr = rms(cutting.left.subarray(erStart, erEnd));
    const rightEr = rms(cutting.right.subarray(erStart, erEnd));
    const erDiffDb = 20 * Math.log10(leftEr / Math.max(rightEr, 1e-12));
    expect(erDiffDb).toBeGreaterThanOrEqual(3.0);

    const bridge = captureReverbIr((r) => r.setPreset('bridge', true), 1.5);
    const bridgeRt = measureRt60(bridge.left, RATE);
    expect(bridgeRt).toBeGreaterThanOrEqual(0.35);
    expect(bridgeRt).toBeLessThanOrEqual(0.55);

    const tunnel = captureReverbIr((r) => r.setPreset('tunnel', true), 3.0);
    const tunnelRt = measureRt60(tunnel.left, RATE);
    expect(tunnelRt).toBeGreaterThanOrEqual(1.6);
    expect(tunnelRt).toBeLessThanOrEqual(2.1);

    // Cabin resonator RT60: 0.06–0.13 s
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

describe('SoundGraph ducking, limiting, and offline harness', () => {
  it('ducks RadioBus by 9–11 dB within 25 ms when ImpactBus triggers', () => {
    const duration = 0.6;
    const total = Math.ceil((duration * RATE) / BLOCK) * BLOCK;
    const radioL = makeSine(440, total, 0.25);
    const radioR = makeSine(440, total, 0.25);

    // Reference without impact
    const refRenderer = new OfflineRenderer(RATE);
    const ref = refRenderer.render(duration, () => defaultAudioFrame(), radioL, radioR);

    // Run with impact burst injected at t = 0.20 s (sample 9600)
    const impactStart = Math.round(0.2 * RATE);
    const impactEnd = impactStart + Math.round(0.05 * RATE);
    const renderer = new OfflineRenderer(RATE);
    // Keep impact bus silent at the mix output? No, we test via radioIn while impact bus excites ducker.
    // To measure RadioBus level cleanly without impact audio masking the 440 Hz tone, measure Goertzel at 440 Hz!
    let sampleCursor = 0;
    const ducked = renderer.render(
      duration,
      () => {
        const frame = defaultAudioFrame();
        if (sampleCursor >= impactStart && sampleCursor < impactEnd) {
          // Inject 120 Hz impact signal (> -12 dBFS) into ImpactBus so 440 Hz measurement is completely isolated
          const impL = new Float32Array(BLOCK);
          const impR = new Float32Array(BLOCK);
          const w = (2 * Math.PI * 120) / RATE;
          for (let i = 0; i < BLOCK; i++) {
            const v = Math.sin(w * (sampleCursor + i)) * 0.55;
            impL[i] = v;
            impR[i] = v;
          }
          renderer.graph.injectBus('impact', impL, impR);
        }
        sampleCursor += BLOCK;
        return frame;
      },
      radioL,
      radioR,
    );

    // Measure 440 Hz RadioBus level in the window [25 ms, 45 ms] after impact start
    const winStart = impactStart + Math.round(0.025 * RATE);
    const winEnd = impactStart + Math.round(0.045 * RATE);
    const ref440 = goertzel(ref.left.subarray(winStart, winEnd), 440, RATE);
    const ducked440 = goertzel(ducked.left.subarray(winStart, winEnd), 440, RATE);
    const duckDb = 20 * Math.log10(ref440 / Math.max(ducked440, 1e-12));
    expect(duckDb).toBeGreaterThanOrEqual(9.0);
    expect(duckDb).toBeLessThanOrEqual(11.0);
  });

  it('caps +12 dB overload to <= 0.891 in TruePeakLimiter and SoundGraph', () => {
    const limiter = new TruePeakLimiter(RATE);
    const n = RATE / 2;
    const inL = makeSine(1_000, n, 4.0); // +12 dBFS overload
    const inR = makeSine(1_370, n, 4.0);
    // Add sharp transient spike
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
    expect(truePeak2x(outL)).toBeLessThanOrEqual(0.8915);
    expect(outL.every((v) => Number.isFinite(v))).toBe(true);

    // Also verify end-to-end through SoundGraph
    const graph = new SoundGraph(RATE);
    const gOutL = new Float32Array(BLOCK);
    const gOutR = new Float32Array(BLOCK);
    const hot = new Float32Array(BLOCK).fill(4.0);
    for (let q = 0; q < 20; q++) {
      graph.injectBus('impact', hot, hot);
      graph.render(gOutL, gOutR);
      expect(peak(gOutL)).toBeLessThanOrEqual(0.891);
      expect(peak(gOutR)).toBeLessThanOrEqual(0.891);
    }
  });

  it('encodes valid WAV headers and measures ITU-R BS.1770-4 LUFS accurately', () => {
    // Stereo 1 kHz sine at -18 dBFS peak -> RMS -21 dBFS per channel -> stereo sum ~ -18 LUFS
    const amp = Math.pow(10, -18 / 20);
    const toneL = makeSine(1_000, RATE * 2, amp);
    const toneR = makeSine(1_000, RATE * 2, amp);
    const lufs = integratedLufs(toneL, toneR, RATE);
    expect(lufs).toBeGreaterThan(-19.0);
    expect(lufs).toBeLessThan(-17.0);

    const wav = encodeWav16(toneL.subarray(0, 1024), toneR.subarray(0, 1024), RATE);
    expect(wav.byteLength).toBe(44 + 1024 * 2 * 2);
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe('RIFF');
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe('WAVE');
  });
});

describe('SamplePlayer (32 voices, crossfaded looping, per-car eviction)', () => {
  it('supports 32 concurrent voices, seamless loop crossfade <= -50 dBFS, and per-car eviction', () => {
    const player = new SamplePlayer(RATE);

    // Missing sample returns -1 without throwing
    expect(player.play('does_not_exist', { bus: 'ui' })).toBe(-1);

    // Create a sample whose raw loop boundary has a sharp discontinuity if not crossfaded:
    // Use a 200 Hz sine whose period (240 samples) does NOT divide loopLength (10,000 samples)
    const sampleLen = 12_000;
    const rawLoop = makeInt16Sine(200, sampleLen, 0.5);
    const sharedSample: LoadedSample = {
      id: 'shared_bed',
      sampleRate: RATE,
      channels: 1,
      left: rawLoop,
      loopStart: 1_920,
      loopEnd: 11_920, // 10,000 samples (not multiple of 240 -> phase mismatch without crossfade)
      crossfadeSamples: 1_920, // 40 ms crossfade
    };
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
    const gt3Band2: LoadedSample = {
      id: 'gt3_on_2',
      sampleRate: RATE,
      channels: 1,
      left: makeInt16Sine(300, 8_000, 0.5),
      loopStart: 960,
      loopEnd: 7_500,
      crossfadeSamples: 960,
      car: 'gt3',
      rpm: 4000,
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

    player.loadSample(sharedSample);
    player.loadSample(gt3Band1);
    player.loadSample(gt3Band2);
    player.loadSample(jeskoBand1);

    const expectedTotalBytes =
      sharedSample.left.byteLength +
      gt3Band1.left.byteLength +
      gt3Band2.left.byteLength +
      jeskoBand1.left.byteLength;
    expect(player.getDecodedBytes()).toBe(expectedTotalBytes);

    // Measure seamless crossfade at loop wrap boundary for shared_bed
    const voiceId = player.play('shared_bed', { bus: 'ambience', loop: true, gain: 1 });
    expect(voiceId).toBeGreaterThanOrEqual(0);
    const total = 24_000; // wraps twice
    const outL = new Float32Array(total);
    const outR = new Float32Array(total);
    for (let at = 0; at < total; at += BLOCK) {
      player.renderVoiceTo(voiceId, outL.subarray(at, at + BLOCK), outR.subarray(at, at + BLOCK));
    }
    // Check 2nd-order difference (click detector) around every loop wrap in steady-state
    let maxClick = 0;
    for (let i = 2000; i < total - 2; i++) {
      // Smooth 200 Hz sine has 2nd diff ~ (2*pi*200/48000)^2 * 0.5 ~ 0.00034; a seam jump produces huge spike
      const d2 = Math.abs(outL[i + 1]! - 2 * outL[i]! + outL[i - 1]!);
      if (d2 > maxClick) maxClick = d2;
    }
    expect(dbfs(maxClick)).toBeLessThanOrEqual(-50);
    player.stopVoice(voiceId);

    // Play 32 concurrent voices across shared + car samples
    const voices: number[] = [];
    for (let i = 0; i < 32; i++) {
      const id = i < 4 ? 'gt3_on_1' : i < 8 ? 'gt3_on_2' : i < 12 ? 'jesko_on_1' : 'shared_bed';
      const v = player.play(id, { bus: 'engine', loop: true, gain: 0.05, rate: 0.9 + (i % 5) * 0.05 });
      expect(v).toBeGreaterThanOrEqual(0);
      voices.push(v);
    }
    expect(player.activeVoiceCount()).toBe(32);

    // Evict gt3 pack: frees its 8 voices and reduces decoded bytes by exact pack size
    const gt3Bytes = gt3Band1.left.byteLength + gt3Band2.left.byteLength;
    const evicted = player.unloadCar('gt3');
    expect(evicted).toBe(gt3Bytes);
    expect(player.getDecodedBytes()).toBe(expectedTotalBytes - gt3Bytes);
    expect(player.activeVoiceCount()).toBe(24);
    expect(player.getSamplesForCar('gt3').length).toBe(0);
    expect(player.getSamplesForCar('jesko').length).toBe(1);
    expect(player.play('gt3_on_1', { bus: 'engine' })).toBe(-1);
  });
});

describe('SoundGraph CPU and steady-state allocation budget', () => {
  it('renders 4 s worst-case full load in < 1,200 ms CPU and < 256 KB heap delta', () => {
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

    // Activate all 32 voices across buses
    const buses = ['engine', 'chassis', 'impact', 'world', 'ambience', 'ui'] as const;
    for (let i = 0; i < 32; i++) {
      graph.samples.play('stress_loop', {
        bus: buses[i % buses.length]!,
        loop: true,
        gain: 0.03,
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
      camera: {
        ...defaultAudioFrame().camera,
        view: 'cockpit' as const,
      },
      chassis: { ...defaultAudioFrame().chassis, speed: 55, slip: 0.4, wet: 0.8 },
    };
    graph.setFrame(frame);

    // Warmup JIT (500 quanta)
    for (let q = 0; q < 500; q++) graph.render(outL, outR, radioL, radioR);

    const quanta = Math.ceil((4 * RATE) / BLOCK); // 1,500 quanta = 4 s
    const cpuBefore = process.cpuUsage();
    const heapBefore = process.memoryUsage().heapUsed;
    for (let q = 0; q < quanta; q++) {
      graph.render(outL, outR, radioL, radioR);
    }
    const cpuDelta = process.cpuUsage(cpuBefore);
    const heapDelta = process.memoryUsage().heapUsed - heapBefore;

    const totalCpuMs = (cpuDelta.user + cpuDelta.system) / 1000;
    expect(totalCpuMs).toBeLessThan(1_200);
    expect(heapDelta).toBeLessThan(256 * 1024);
    expect(outL.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.891)).toBe(true);
    expect(outR.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.891)).toBe(true);
  });
});
