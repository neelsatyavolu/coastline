/** Pure-TS 6-tap directional Early Reflections + 8-channel Walsh-Hadamard FDN reverb & 4-channel CabinResonator. */

import type { SpacePreset } from '../types';
import { clamp, clamp01, dbToGain, lerp, SmoothedBiquad } from './primitives';

const HADAMARD_8_SCALE = 1 / Math.SQRT2 / 2; // 1 / sqrt(8)
const HADAMARD_4_SCALE = 0.5; // 1 / sqrt(4)

/** Mutually prime delay lengths (in samples @ 48 kHz) for rich, metallic-free 8-ch FDN tail. */
const FDN8_BASE_DELAYS = [613, 739, 887, 1031, 1187, 1361, 1543, 1733] as const;

/** 6 directional early-reflection tap times (ms) spanning 12–42 ms. */
const ER_TAPS_MS = [12.3, 18.1, 23.7, 29.4, 35.6, 41.8] as const;
const ER_TAPS_GAIN = [0.42, 0.36, 0.31, 0.26, 0.22, 0.18] as const;

interface SpaceParams {
  rt60: number;
  preDelayMs: number;
  lpHz: number;
  hpHz: number;
  erWet: number;
  erPan: number; // -1 = full left (inland cliff), 0 = balanced
  fdnWet: number;
  damping: number;
}

const PRESET_TABLE: Readonly<Record<Exclude<SpacePreset, 'cabin'>, SpaceParams>> = {
  open: {
    rt60: 0.22,
    preDelayMs: 18,
    lpHz: 2_200,
    hpHz: 110,
    erWet: dbToGain(-20),
    erPan: 0,
    fdnWet: dbToGain(-20),
    damping: 0.08,
  },
  cutting: {
    rt60: 0.55,
    preDelayMs: 16,
    lpHz: 4_500,
    hpHz: 100,
    erWet: dbToGain(-6),
    erPan: -0.78, // Left-biased inland rock cliff
    fdnWet: dbToGain(-11),
    damping: 0.06,
  },
  bridge: {
    rt60: 0.45,
    preDelayMs: 28,
    lpHz: 1_600,
    hpHz: 180,
    erWet: dbToGain(-11),
    erPan: 0,
    fdnWet: dbToGain(-11),
    damping: 0.07,
  },
  tunnel: {
    rt60: 1.85,
    preDelayMs: 8,
    lpHz: 3_500,
    hpHz: 95,
    erWet: dbToGain(-8),
    erPan: 0,
    fdnWet: dbToGain(-3.5),
    damping: 0.05,
  },
};

/**
 * Environmental reverb combining 6 directional early-reflection taps and an 8-channel
 * Walsh-Hadamard FDN. Morphs smoothly across open coast, rock cutting, bridge, and tunnel.
 */
export class SpaceReverb {
  private readonly preBufL: Float32Array;
  private readonly preBufR: Float32Array;
  private readonly preMask: number;
  private preWrite = 0;

  private readonly erTapSamples = new Int32Array(6);

  private readonly delays: Float32Array[];
  private readonly delayLens = new Int32Array(8);
  private readonly delayIdx = new Int32Array(8);
  private readonly lpState = new Float32Array(8);
  private readonly feedback = new Float32Array(8);
  private readonly targetFeedback = new Float32Array(8);
  private readonly readScratch = new Float32Array(8);

  private readonly outLpL: SmoothedBiquad;
  private readonly outLpR: SmoothedBiquad;
  private readonly outHpL: SmoothedBiquad;
  private readonly outHpR: SmoothedBiquad;

  private preDelaySamples: number;
  private targetPreDelaySamples: number;
  private erWet: number;
  private targetErWet: number;
  private erPan: number;
  private targetErPan: number;
  private fdnWet: number;
  private targetFdnWet: number;
  private damping: number;
  private targetDamping: number;
  private readonly smoothCoeff: number;

  constructor(private readonly sampleRate: number) {
    // Pre-delay + ER buffer (needs at least 60 ms)
    const minPre = Math.ceil(0.08 * sampleRate);
    let preCap = 256;
    while (preCap < minPre) preCap <<= 1;
    this.preBufL = new Float32Array(preCap);
    this.preBufR = new Float32Array(preCap);
    this.preMask = preCap - 1;

    for (let i = 0; i < 6; i++) {
      this.erTapSamples[i] = Math.max(1, Math.round((ER_TAPS_MS[i]! / 1000) * sampleRate));
    }

    const scale = sampleRate / 48_000;
    this.delays = [];
    for (let i = 0; i < 8; i++) {
      const len = Math.max(64, Math.round(FDN8_BASE_DELAYS[i]! * scale));
      this.delayLens[i] = len;
      this.delays.push(new Float32Array(len));
    }

    this.outLpL = new SmoothedBiquad('lowpass', sampleRate, 2_200, 0.7071, 0, 0.025);
    this.outLpR = new SmoothedBiquad('lowpass', sampleRate, 2_200, 0.7071, 0, 0.025);
    this.outHpL = new SmoothedBiquad('highpass', sampleRate, 110, 0.7071, 0, 0.025);
    this.outHpR = new SmoothedBiquad('highpass', sampleRate, 110, 0.7071, 0, 0.025);

    this.smoothCoeff = 1 - Math.exp(-1 / (0.025 * sampleRate));
    this.preDelaySamples = 1;
    this.targetPreDelaySamples = 1;
    this.erWet = 0.1;
    this.targetErWet = 0.1;
    this.erPan = 0;
    this.targetErPan = 0;
    this.fdnWet = 0.1;
    this.targetFdnWet = 0.1;
    this.damping = 0.08;
    this.targetDamping = 0.08;

    this.setPreset('open', true);
  }

  private applyParams(p: SpaceParams, snap: boolean): void {
    // Compensate slightly for gentle one-pole loop damping so broadband Schroeder T30 matches nominal RT60
    const effectiveRt = Math.max(0.05, p.rt60 * (1 + p.damping * 0.45));
    for (let i = 0; i < 8; i++) {
      const len = this.delayLens[i]!;
      const g = Math.pow(10, (-3 * len) / (effectiveRt * this.sampleRate));
      this.targetFeedback[i] = clamp(g, 0, 0.9985);
      if (snap) this.feedback[i] = this.targetFeedback[i]!;
    }

    this.targetPreDelaySamples = clamp((p.preDelayMs / 1000) * this.sampleRate, 1, this.preMask - 4);
    this.targetErWet = p.erWet;
    this.targetErPan = clamp(p.erPan, -1, 1);
    this.targetFdnWet = p.fdnWet;
    this.targetDamping = clamp(p.damping, 0, 0.5);

    if (snap) {
      this.preDelaySamples = this.targetPreDelaySamples;
      this.erWet = this.targetErWet;
      this.erPan = this.targetErPan;
      this.fdnWet = this.targetFdnWet;
      this.damping = this.targetDamping;
      this.outLpL.snap(p.lpHz, 0.7071);
      this.outLpR.snap(p.lpHz, 0.7071);
      this.outHpL.snap(p.hpHz, 0.7071);
      this.outHpR.snap(p.hpHz, 0.7071);
    } else {
      this.outLpL.setTarget(p.lpHz, 0.7071);
      this.outLpR.setTarget(p.lpHz, 0.7071);
      this.outHpL.setTarget(p.hpHz, 0.7071);
      this.outHpR.setTarget(p.hpHz, 0.7071);
    }
  }

  setPreset(preset: Exclude<SpacePreset, 'cabin'>, snap = false): void {
    this.applyParams(PRESET_TABLE[preset], snap);
  }

  /** Smoothly morph reverb parameters from live road environment state. */
  setEnvironment(walls: number, bridge: boolean, tunnel: number, snap = false): void {
    const w = clamp01(walls);
    const t = clamp01(tunnel);
    const b = bridge ? 1 : 0;

    const open = PRESET_TABLE.open;
    const cut = PRESET_TABLE.cutting;
    const brg = PRESET_TABLE.bridge;
    const tun = PRESET_TABLE.tunnel;

    // Blend open -> cutting (by walls) -> bridge -> tunnel (highest priority)
    let rt60 = lerp(open.rt60, cut.rt60, w);
    let preDelayMs = lerp(open.preDelayMs, cut.preDelayMs, w);
    let lpHz = lerp(open.lpHz, cut.lpHz, w);
    let hpHz = lerp(open.hpHz, cut.hpHz, w);
    let erWet = lerp(open.erWet, cut.erWet, w);
    let erPan = lerp(open.erPan, cut.erPan, w);
    let fdnWet = lerp(open.fdnWet, cut.fdnWet, w);
    let damping = lerp(open.damping, cut.damping, w);

    if (b > 0) {
      rt60 = lerp(rt60, brg.rt60, b);
      preDelayMs = lerp(preDelayMs, brg.preDelayMs, b);
      lpHz = lerp(lpHz, brg.lpHz, b);
      hpHz = lerp(hpHz, brg.hpHz, b);
      erWet = lerp(erWet, brg.erWet, b);
      erPan = lerp(erPan, brg.erPan, b);
      fdnWet = lerp(fdnWet, brg.fdnWet, b);
      damping = lerp(damping, brg.damping, b);
    }
    if (t > 0) {
      rt60 = lerp(rt60, tun.rt60, t);
      preDelayMs = lerp(preDelayMs, tun.preDelayMs, t);
      lpHz = lerp(lpHz, tun.lpHz, t);
      hpHz = lerp(hpHz, tun.hpHz, t);
      erWet = lerp(erWet, tun.erWet, t);
      erPan = lerp(erPan, tun.erPan, t);
      fdnWet = lerp(fdnWet, tun.fdnWet, t);
      damping = lerp(damping, tun.damping, t);
    }

    this.applyParams(
      { rt60, preDelayMs, lpHz, hpHz, erWet, erPan, fdnWet, damping },
      snap,
    );
  }

  reset(): void {
    this.preBufL.fill(0);
    this.preBufR.fill(0);
    this.preWrite = 0;
    for (let i = 0; i < 8; i++) {
      this.delays[i]!.fill(0);
      this.delayIdx[i] = 0;
      this.lpState[i] = 0;
    }
    this.outLpL.reset();
    this.outLpR.reset();
    this.outHpL.reset();
    this.outHpR.reset();
  }

  /** Process stereo send into stereo wet reverb output (accumulates if `accumulate` is true). */
  processBlock(
    inL: Float32Array,
    inR: Float32Array,
    outL: Float32Array,
    outR: Float32Array,
    accumulate = false,
  ): void {
    const n = inL.length;
    const c = this.smoothCoeff;
    const preMask = this.preMask;
    const preBufL = this.preBufL;
    const preBufR = this.preBufR;
    const erTaps = this.erTapSamples;
    const read = this.readScratch;
    const lpState = this.lpState;
    const fb = this.feedback;
    const targetFb = this.targetFeedback;
    const delays = this.delays;
    const delayLens = this.delayLens;
    const delayIdx = this.delayIdx;

    for (let s = 0; s < n; s++) {
      this.preDelaySamples += (this.targetPreDelaySamples - this.preDelaySamples) * c;
      this.erWet += (this.targetErWet - this.erWet) * c;
      this.erPan += (this.targetErPan - this.erPan) * c;
      this.fdnWet += (this.targetFdnWet - this.fdnWet) * c;
      this.damping += (this.targetDamping - this.damping) * c;
      for (let i = 0; i < 8; i++) {
        fb[i] = fb[i]! + (targetFb[i]! - fb[i]!) * c;
      }

      const xL = inL[s]!;
      const xR = inR[s]!;
      const wIdx = this.preWrite;
      preBufL[wIdx] = xL;
      preBufR[wIdx] = xR;

      // 6 directional Early Reflection taps
      const erAngle = (this.erPan + 1) * (Math.PI * 0.25);
      const erGainL = Math.cos(erAngle);
      const erGainR = Math.sin(erAngle);
      let erSumL = 0;
      let erSumR = 0;
      for (let t = 0; t < 6; t++) {
        const tapIdx = (wIdx - erTaps[t]!) & preMask;
        const monoTap = (preBufL[tapIdx]! + preBufR[tapIdx]!) * 0.5 * ER_TAPS_GAIN[t]!;
        // Slight alternating stereo spread for natural reflections when centered, strong left bias in cutting
        const spread = t % 2 === 0 ? 1.05 : 0.95;
        erSumL += monoTap * erGainL * spread;
        erSumR += monoTap * erGainR * (2 - spread);
      }

      // Pre-delayed stereo feed into 8-ch FDN
      const pdInt = Math.floor(this.preDelaySamples);
      const pdIdx = (wIdx - pdInt) & preMask;
      const feedL = preBufL[pdIdx]!;
      const feedR = preBufR[pdIdx]!;
      this.preWrite = (wIdx + 1) & preMask;

      // Read all 8 FDN lines + apply gentle one-pole damping
      const damp = this.damping;
      const oneMinusDamp = 1 - damp;
      for (let i = 0; i < 8; i++) {
        const raw = delays[i]![delayIdx[i]!]!;
        const filtered = oneMinusDamp * raw + damp * lpState[i]!;
        lpState[i] = filtered;
        read[i] = filtered;
      }

      // Fast 8-point Walsh-Hadamard transform (orthogonal energy-preserving mixing)
      const a0 = read[0]! + read[1]!;
      const a1 = read[0]! - read[1]!;
      const a2 = read[2]! + read[3]!;
      const a3 = read[2]! - read[3]!;
      const a4 = read[4]! + read[5]!;
      const a5 = read[4]! - read[5]!;
      const a6 = read[6]! + read[7]!;
      const a7 = read[6]! - read[7]!;

      const b0 = a0 + a2;
      const b1 = a1 + a3;
      const b2 = a0 - a2;
      const b3 = a1 - a3;
      const b4 = a4 + a6;
      const b5 = a5 + a7;
      const b6 = a4 - a6;
      const b7 = a5 - a7;

      const m0 = (b0 + b4) * HADAMARD_8_SCALE;
      const m1 = (b1 + b5) * HADAMARD_8_SCALE;
      const m2 = (b2 + b6) * HADAMARD_8_SCALE;
      const m3 = (b3 + b7) * HADAMARD_8_SCALE;
      const m4 = (b0 - b4) * HADAMARD_8_SCALE;
      const m5 = (b1 - b5) * HADAMARD_8_SCALE;
      const m6 = (b2 - b6) * HADAMARD_8_SCALE;
      const m7 = (b3 - b7) * HADAMARD_8_SCALE;

      // Feed stereo input into alternating channels (norm = 1/sqrt(8) per channel)
      const inScale = HADAMARD_8_SCALE;
      const next0 = m0 * fb[0]! + feedL * inScale;
      const next1 = m1 * fb[1]! + feedR * inScale;
      const next2 = m2 * fb[2]! + feedL * inScale;
      const next3 = m3 * fb[3]! + feedR * inScale;
      const next4 = m4 * fb[4]! - feedL * inScale;
      const next5 = m5 * fb[5]! - feedR * inScale;
      const next6 = m6 * fb[6]! + feedL * inScale;
      const next7 = m7 * fb[7]! - feedR * inScale;

      delays[0]![delayIdx[0]!] = next0;
      delays[1]![delayIdx[1]!] = next1;
      delays[2]![delayIdx[2]!] = next2;
      delays[3]![delayIdx[3]!] = next3;
      delays[4]![delayIdx[4]!] = next4;
      delays[5]![delayIdx[5]!] = next5;
      delays[6]![delayIdx[6]!] = next6;
      delays[7]![delayIdx[7]!] = next7;

      for (let i = 0; i < 8; i++) {
        let idx = delayIdx[i]! + 1;
        if (idx >= delayLens[i]!) idx = 0;
        delayIdx[i] = idx;
      }

      // Decorrelated stereo tap-out from FDN
      const fdnL = (read[0]! + read[2]! - read[4]! + read[6]!) * 0.5;
      const fdnR = (read[1]! - read[3]! + read[5]! + read[7]!) * 0.5;

      const wetL = this.outHpL.run(this.outLpL.run(erSumL * this.erWet + fdnL * this.fdnWet));
      const wetR = this.outHpR.run(this.outLpR.run(erSumR * this.erWet + fdnR * this.fdnWet));

      if (accumulate) {
        outL[s] = outL[s]! + wetL;
        outR[s] = outR[s]! + wetR;
      } else {
        outL[s] = wetL;
        outR[s] = wetR;
      }
    }
  }
}

const CABIN_BASE_DELAYS = [149, 211, 277, 353] as const;

/**
 * 4-channel damped cabin resonator (RT60 ~ 0.09 s closed, halved on open-top vanquish)
 * with 120–450 Hz cockpit warmth.
 */
export class CabinResonator {
  private readonly delays: Float32Array[];
  private readonly lens = new Int32Array(4);
  private readonly idx = new Int32Array(4);
  private readonly lpState = new Float32Array(4);
  private readonly fb = new Float32Array(4);
  private readonly warmL: SmoothedBiquad;
  private readonly warmR: SmoothedBiquad;
  private wet = 0.28;

  constructor(private readonly sampleRate: number) {
    const scale = sampleRate / 48_000;
    this.delays = [];
    for (let i = 0; i < 4; i++) {
      const len = Math.max(32, Math.round(CABIN_BASE_DELAYS[i]! * scale));
      this.lens[i] = len;
      this.delays.push(new Float32Array(len));
    }
    this.warmL = new SmoothedBiquad('peaking', sampleRate, 240, 0.8, 3.5, 0.02);
    this.warmR = new SmoothedBiquad('peaking', sampleRate, 240, 0.8, 3.5, 0.02);
    this.setOpenTop(false);
  }

  setOpenTop(openTop: boolean): void {
    const rt60 = openTop ? 0.048 : 0.09;
    this.wet = openTop ? 0.14 : 0.28;
    const effectiveRt = rt60 * 1.05;
    for (let i = 0; i < 4; i++) {
      const len = this.lens[i]!;
      this.fb[i] = clamp(Math.pow(10, (-3 * len) / (effectiveRt * this.sampleRate)), 0, 0.99);
    }
    this.warmL.setTarget(240, 0.8, openTop ? 1.5 : 3.5);
    this.warmR.setTarget(240, 0.8, openTop ? 1.5 : 3.5);
  }

  reset(): void {
    for (let i = 0; i < 4; i++) {
      this.delays[i]!.fill(0);
      this.idx[i] = 0;
      this.lpState[i] = 0;
    }
    this.warmL.reset();
    this.warmR.reset();
  }

  processBlock(
    inL: Float32Array,
    inR: Float32Array,
    outL: Float32Array,
    outR: Float32Array,
    accumulate = false,
  ): void {
    const n = inL.length;
    const damp = 0.1;
    const oneMinusDamp = 1 - damp;
    const delays = this.delays;
    const lens = this.lens;
    const idx = this.idx;
    const lp = this.lpState;
    const fb = this.fb;

    for (let s = 0; s < n; s++) {
      const r0 = oneMinusDamp * delays[0]![idx[0]!]! + damp * lp[0]!;
      const r1 = oneMinusDamp * delays[1]![idx[1]!]! + damp * lp[1]!;
      const r2 = oneMinusDamp * delays[2]![idx[2]!]! + damp * lp[2]!;
      const r3 = oneMinusDamp * delays[3]![idx[3]!]! + damp * lp[3]!;
      lp[0] = r0;
      lp[1] = r1;
      lp[2] = r2;
      lp[3] = r3;

      const m0 = (r0 + r1 + r2 + r3) * HADAMARD_4_SCALE;
      const m1 = (r0 - r1 + r2 - r3) * HADAMARD_4_SCALE;
      const m2 = (r0 + r1 - r2 - r3) * HADAMARD_4_SCALE;
      const m3 = (r0 - r1 - r2 + r3) * HADAMARD_4_SCALE;

      const xL = inL[s]! * 0.5;
      const xR = inR[s]! * 0.5;
      delays[0]![idx[0]!] = m0 * fb[0]! + xL;
      delays[1]![idx[1]!] = m1 * fb[1]! + xR;
      delays[2]![idx[2]!] = m2 * fb[2]! + xL;
      delays[3]![idx[3]!] = m3 * fb[3]! - xR;

      for (let i = 0; i < 4; i++) {
        let next = idx[i]! + 1;
        if (next >= lens[i]!) next = 0;
        idx[i] = next;
      }

      const yL = this.warmL.run((r0 + r2) * 0.7071 * this.wet);
      const yR = this.warmR.run((r1 - r3) * 0.7071 * this.wet);

      if (accumulate) {
        outL[s] = outL[s]! + yL;
        outR[s] = outR[s]! + yR;
      } else {
        outL[s] = yL;
        outR[s] = yR;
      }
    }
  }
}
