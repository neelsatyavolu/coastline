/** Pure-TS 6-tap directional Early Reflections + 8-ch Walsh-Hadamard FDN reverb & 4-ch CabinResonator. */

import type { SpacePreset } from '../types';
import {
  clamp,
  clamp01,
  dbToGain,
  flushDenormal,
  isSubnormalNumber,
  lerp,
  SmoothedBiquad,
} from './primitives';

const HADAMARD_8_SCALE = 1 / Math.SQRT2 / 2;
const HADAMARD_4_SCALE = 0.5;
const SUBNORMAL_F32 = 1.17549435e-38;

const FDN8_BASE_DELAYS = [613, 739, 887, 1031, 1187, 1361, 1543, 1733] as const;
const ER_TAPS_MS = [12.3, 18.1, 23.7, 29.4, 35.6, 41.8] as const;
const ER_TAPS_GAIN = [0.42, 0.36, 0.31, 0.26, 0.22, 0.18] as const;

interface SpaceParams {
  readonly rt60: number;
  readonly preDelayMs: number;
  readonly lpHz: number;
  readonly hpHz: number;
  readonly erWet: number;
  readonly erPan: number;
  readonly fdnWet: number;
  readonly damping: number;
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
    erPan: -0.78,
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
 * Walsh-Hadamard FDN. Uses block-level output filtering, cached ER pan trig, and
 * denormal flushing for zero allocations per quantum.
 */
export class SpaceReverb {
  private readonly preBufL: Float32Array;
  private readonly preBufR: Float32Array;
  private readonly preMask: number;
  private preWrite = 0;

  private readonly erTapSamples = new Int32Array(6);

  private readonly d0: Float32Array;
  private readonly d1: Float32Array;
  private readonly d2: Float32Array;
  private readonly d3: Float32Array;
  private readonly d4: Float32Array;
  private readonly d5: Float32Array;
  private readonly d6: Float32Array;
  private readonly d7: Float32Array;
  private readonly delays: readonly Float32Array[];
  private readonly delayLens = new Int32Array(8);
  private readonly delayIdx = new Int32Array(8);
  private readonly lpState = new Float64Array(8);
  private readonly feedback = new Float64Array(8);
  private readonly targetFeedback = new Float64Array(8);

  private readonly outLpL: SmoothedBiquad;
  private readonly outLpR: SmoothedBiquad;
  private readonly outHpL: SmoothedBiquad;
  private readonly outHpR: SmoothedBiquad;
  private wetScratchL: Float32Array;
  private wetScratchR: Float32Array;

  private preDelaySamples = 1;
  private targetPreDelaySamples = 1;
  private erWet = 0.1;
  private targetErWet = 0.1;
  private erPan = 0;
  private targetErPan = 0;
  private cachedErGainL = Math.SQRT1_2;
  private cachedErGainR = Math.SQRT1_2;
  private cachedErPan = 0;
  private fdnWet = 0.1;
  private targetFdnWet = 0.1;
  private damping = 0.08;
  private targetDamping = 0.08;
  private lastEnvWalls = -1;
  private lastEnvBridge = false;
  private lastEnvTunnel = -1;
  private readonly smoothCoeff: number;

  constructor(private readonly sampleRate: number, initialBlockSize = 128) {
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
    const bufs: Float32Array[] = [];
    for (let i = 0; i < 8; i++) {
      const len = Math.max(64, Math.round(FDN8_BASE_DELAYS[i]! * scale));
      this.delayLens[i] = len;
      bufs.push(new Float32Array(len));
    }
    this.d0 = bufs[0]!;
    this.d1 = bufs[1]!;
    this.d2 = bufs[2]!;
    this.d3 = bufs[3]!;
    this.d4 = bufs[4]!;
    this.d5 = bufs[5]!;
    this.d6 = bufs[6]!;
    this.d7 = bufs[7]!;
    this.delays = bufs;

    this.outLpL = new SmoothedBiquad('lowpass', sampleRate, 2_200, 0.7071, 0, 0.025);
    this.outLpR = new SmoothedBiquad('lowpass', sampleRate, 2_200, 0.7071, 0, 0.025);
    this.outHpL = new SmoothedBiquad('highpass', sampleRate, 110, 0.7071, 0, 0.025);
    this.outHpR = new SmoothedBiquad('highpass', sampleRate, 110, 0.7071, 0, 0.025);
    this.wetScratchL = new Float32Array(initialBlockSize);
    this.wetScratchR = new Float32Array(initialBlockSize);

    this.smoothCoeff = 1 - Math.exp(-1 / (0.025 * sampleRate));
    this.setPreset('open', true);
  }

  private applyScalars(
    rt60: number,
    preDelayMs: number,
    lpHz: number,
    hpHz: number,
    erWet: number,
    erPan: number,
    fdnWet: number,
    damping: number,
    snap: boolean,
  ): void {
    const safeDamp = clamp(damping, 0, 0.5);
    const safeRt = clamp(rt60, 0.05, 8);
    const effectiveRt = safeRt * (1 + safeDamp * 0.45);
    for (let i = 0; i < 8; i++) {
      const len = this.delayLens[i]!;
      const g = clamp(Math.pow(10, (-3 * len) / (effectiveRt * this.sampleRate)), 0, 0.9985);
      this.targetFeedback[i] = g;
      if (snap) this.feedback[i] = g;
    }

    this.targetPreDelaySamples = clamp((preDelayMs / 1000) * this.sampleRate, 1, this.preMask - 4);
    this.targetErWet = clamp(erWet, 0, 2);
    this.targetErPan = clamp(erPan, -1, 1);
    this.targetFdnWet = clamp(fdnWet, 0, 2);
    this.targetDamping = safeDamp;

    if (snap) {
      this.preDelaySamples = this.targetPreDelaySamples;
      this.erWet = this.targetErWet;
      this.erPan = this.targetErPan;
      this.fdnWet = this.targetFdnWet;
      this.damping = this.targetDamping;
      const erAngle = (this.erPan + 1) * (Math.PI * 0.25);
      this.cachedErGainL = Math.cos(erAngle);
      this.cachedErGainR = Math.sin(erAngle);
      this.cachedErPan = this.erPan;
      this.outLpL.snap(lpHz, 0.7071);
      this.outLpR.snap(lpHz, 0.7071);
      this.outHpL.snap(hpHz, 0.7071);
      this.outHpR.snap(hpHz, 0.7071);
    } else {
      this.outLpL.setTarget(lpHz, 0.7071);
      this.outLpR.setTarget(lpHz, 0.7071);
      this.outHpL.setTarget(hpHz, 0.7071);
      this.outHpR.setTarget(hpHz, 0.7071);
    }
  }

  setPreset(preset: Exclude<SpacePreset, 'cabin'>, snap = false): void {
    this.lastEnvWalls = -1;
    this.lastEnvTunnel = -1;
    const p = PRESET_TABLE[preset];
    this.applyScalars(p.rt60, p.preDelayMs, p.lpHz, p.hpHz, p.erWet, p.erPan, p.fdnWet, p.damping, snap);
  }

  /** Smoothly morph reverb parameters from live road environment state (zero allocations). */
  setEnvironment(walls: number, bridge: boolean, tunnel: number, snap = false): void {
    const w = clamp01(walls);
    const t = clamp01(tunnel);
    if (!snap && w === this.lastEnvWalls && bridge === this.lastEnvBridge && t === this.lastEnvTunnel) {
      return;
    }
    this.lastEnvWalls = w;
    this.lastEnvBridge = bridge;
    this.lastEnvTunnel = t;
    const b = bridge ? 1 : 0;

    const open = PRESET_TABLE.open;
    const cut = PRESET_TABLE.cutting;
    const brg = PRESET_TABLE.bridge;
    const tun = PRESET_TABLE.tunnel;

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

    this.applyScalars(rt60, preDelayMs, lpHz, hpHz, erWet, erPan, fdnWet, damping, snap);
  }

  hasSubnormalState(): boolean {
    if (
      this.outLpL.hasSubnormalState() ||
      this.outLpR.hasSubnormalState() ||
      this.outHpL.hasSubnormalState() ||
      this.outHpR.hasSubnormalState()
    ) {
      return true;
    }
    for (let i = 0; i < 8; i++) {
      if (isSubnormalNumber(this.lpState[i]!)) return true;
      const buf = this.delays[i]!;
      for (let j = 0; j < buf.length; j++) {
        const v = buf[j]!;
        if (v !== 0 && Math.abs(v) < SUBNORMAL_F32) return true;
      }
    }
    return false;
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

  /** Process stereo send into stereo wet reverb output (zero steady-state allocations). */
  processBlock(
    inL: Float32Array,
    inR: Float32Array,
    outL: Float32Array,
    outR: Float32Array,
    accumulate = false,
    count = inL.length,
  ): void {
    if (accumulate && count > this.wetScratchL.length) {
      this.wetScratchL = new Float32Array(count);
      this.wetScratchR = new Float32Array(count);
    }
    const dstL = accumulate ? this.wetScratchL : outL;
    const dstR = accumulate ? this.wetScratchR : outR;

    const c = this.smoothCoeff;
    const preMask = this.preMask;
    const preBufL = this.preBufL;
    const preBufR = this.preBufR;
    const t0 = this.erTapSamples[0]!;
    const t1 = this.erTapSamples[1]!;
    const t2 = this.erTapSamples[2]!;
    const t3 = this.erTapSamples[3]!;
    const t4 = this.erTapSamples[4]!;
    const t5 = this.erTapSamples[5]!;

    const d0 = this.d0;
    const d1 = this.d1;
    const d2 = this.d2;
    const d3 = this.d3;
    const d4 = this.d4;
    const d5 = this.d5;
    const d6 = this.d6;
    const d7 = this.d7;

    const l0 = this.delayLens[0]!;
    const l1 = this.delayLens[1]!;
    const l2 = this.delayLens[2]!;
    const l3 = this.delayLens[3]!;
    const l4 = this.delayLens[4]!;
    const l5 = this.delayLens[5]!;
    const l6 = this.delayLens[6]!;
    const l7 = this.delayLens[7]!;

    let i0 = this.delayIdx[0]!;
    let i1 = this.delayIdx[1]!;
    let i2 = this.delayIdx[2]!;
    let i3 = this.delayIdx[3]!;
    let i4 = this.delayIdx[4]!;
    let i5 = this.delayIdx[5]!;
    let i6 = this.delayIdx[6]!;
    let i7 = this.delayIdx[7]!;

    let lp0 = this.lpState[0]!;
    let lp1 = this.lpState[1]!;
    let lp2 = this.lpState[2]!;
    let lp3 = this.lpState[3]!;
    let lp4 = this.lpState[4]!;
    let lp5 = this.lpState[5]!;
    let lp6 = this.lpState[6]!;
    let lp7 = this.lpState[7]!;

    let f0 = this.feedback[0]!;
    let f1 = this.feedback[1]!;
    let f2 = this.feedback[2]!;
    let f3 = this.feedback[3]!;
    let f4 = this.feedback[4]!;
    let f5 = this.feedback[5]!;
    let f6 = this.feedback[6]!;
    let f7 = this.feedback[7]!;

    const tf0 = this.targetFeedback[0]!;
    const tf1 = this.targetFeedback[1]!;
    const tf2 = this.targetFeedback[2]!;
    const tf3 = this.targetFeedback[3]!;
    const tf4 = this.targetFeedback[4]!;
    const tf5 = this.targetFeedback[5]!;
    const tf6 = this.targetFeedback[6]!;
    const tf7 = this.targetFeedback[7]!;

    let wIdx = this.preWrite;
    let preDelay = this.preDelaySamples;
    const tPreDelay = this.targetPreDelaySamples;
    let erWet = this.erWet;
    const tErWet = this.targetErWet;
    let erPan = this.erPan;
    const tErPan = this.targetErPan;
    let erGainL = this.cachedErGainL;
    let erGainR = this.cachedErGainR;
    let cachedErPan = this.cachedErPan;
    let fdnWet = this.fdnWet;
    const tFdnWet = this.targetFdnWet;
    let damp = this.damping;
    const tDamp = this.targetDamping;

    const g0 = ER_TAPS_GAIN[0]!;
    const g1 = ER_TAPS_GAIN[1]!;
    const g2 = ER_TAPS_GAIN[2]!;
    const g3 = ER_TAPS_GAIN[3]!;
    const g4 = ER_TAPS_GAIN[4]!;
    const g5 = ER_TAPS_GAIN[5]!;

    for (let s = 0; s < count; s++) {
      preDelay += (tPreDelay - preDelay) * c;
      erWet += (tErWet - erWet) * c;
      erPan += (tErPan - erPan) * c;
      fdnWet += (tFdnWet - fdnWet) * c;
      damp += (tDamp - damp) * c;

      f0 += (tf0 - f0) * c;
      f1 += (tf1 - f1) * c;
      f2 += (tf2 - f2) * c;
      f3 += (tf3 - f3) * c;
      f4 += (tf4 - f4) * c;
      f5 += (tf5 - f5) * c;
      f6 += (tf6 - f6) * c;
      f7 += (tf7 - f7) * c;

      if (Math.abs(erPan - cachedErPan) > 1e-4) {
        const erAngle = (erPan + 1) * (Math.PI * 0.25);
        erGainL = Math.cos(erAngle);
        erGainR = Math.sin(erAngle);
        cachedErPan = erPan;
      }

      const rawL = inL[s]!;
      const rawR = inR[s]!;
      const xL = rawL - rawL === 0 ? rawL : 0;
      const xR = rawR - rawR === 0 ? rawR : 0;
      preBufL[wIdx] = xL;
      preBufR[wIdx] = xR;

      // 6 directional Early Reflection taps (unrolled, zero loop overhead)
      const p0 = (wIdx - t0) & preMask;
      const p1 = (wIdx - t1) & preMask;
      const p2 = (wIdx - t2) & preMask;
      const p3 = (wIdx - t3) & preMask;
      const p4 = (wIdx - t4) & preMask;
      const p5 = (wIdx - t5) & preMask;

      const e0 = (preBufL[p0]! + preBufR[p0]!) * 0.5 * g0;
      const e1 = (preBufL[p1]! + preBufR[p1]!) * 0.5 * g1;
      const e2 = (preBufL[p2]! + preBufR[p2]!) * 0.5 * g2;
      const e3 = (preBufL[p3]! + preBufR[p3]!) * 0.5 * g3;
      const e4 = (preBufL[p4]! + preBufR[p4]!) * 0.5 * g4;
      const e5 = (preBufL[p5]! + preBufR[p5]!) * 0.5 * g5;

      const erEven = e0 + e2 + e4;
      const erOdd = e1 + e3 + e5;
      const erSumL = (erEven * 1.05 + erOdd * 0.95) * erGainL;
      const erSumR = (erEven * 0.95 + erOdd * 1.05) * erGainR;

      const pdIdx = (wIdx - Math.floor(preDelay)) & preMask;
      const feedL = preBufL[pdIdx]! * HADAMARD_8_SCALE;
      const feedR = preBufR[pdIdx]! * HADAMARD_8_SCALE;
      wIdx = (wIdx + 1) & preMask;

      const omd = 1 - damp;
      lp0 = omd * d0[i0]! + damp * lp0;
      lp1 = omd * d1[i1]! + damp * lp1;
      lp2 = omd * d2[i2]! + damp * lp2;
      lp3 = omd * d3[i3]! + damp * lp3;
      lp4 = omd * d4[i4]! + damp * lp4;
      lp5 = omd * d5[i5]! + damp * lp5;
      lp6 = omd * d6[i6]! + damp * lp6;
      lp7 = omd * d7[i7]! + damp * lp7;

      const a0 = lp0 + lp1;
      const a1 = lp0 - lp1;
      const a2 = lp2 + lp3;
      const a3 = lp2 - lp3;
      const a4 = lp4 + lp5;
      const a5 = lp4 - lp5;
      const a6 = lp6 + lp7;
      const a7 = lp6 - lp7;

      const b0 = a0 + a2;
      const b1 = a1 + a3;
      const b2 = a0 - a2;
      const b3 = a1 - a3;
      const b4 = a4 + a6;
      const b5 = a5 + a7;
      const b6 = a4 - a6;
      const b7 = a5 - a7;

      const m0 = (b0 + b4) * HADAMARD_8_SCALE * f0 + feedL;
      const m1 = (b1 + b5) * HADAMARD_8_SCALE * f1 + feedR;
      const m2 = (b2 + b6) * HADAMARD_8_SCALE * f2 + feedL;
      const m3 = (b3 + b7) * HADAMARD_8_SCALE * f3 + feedR;
      const m4 = (b0 - b4) * HADAMARD_8_SCALE * f4 - feedL;
      const m5 = (b1 - b5) * HADAMARD_8_SCALE * f5 - feedR;
      const m6 = (b2 - b6) * HADAMARD_8_SCALE * f6 + feedL;
      const m7 = (b3 - b7) * HADAMARD_8_SCALE * f7 - feedR;

      // Flush tiny values before Float32 write to eliminate Float32 subnormals
      d0[i0] = m0 > -1e-20 && m0 < 1e-20 ? 0 : m0;
      d1[i1] = m1 > -1e-20 && m1 < 1e-20 ? 0 : m1;
      d2[i2] = m2 > -1e-20 && m2 < 1e-20 ? 0 : m2;
      d3[i3] = m3 > -1e-20 && m3 < 1e-20 ? 0 : m3;
      d4[i4] = m4 > -1e-20 && m4 < 1e-20 ? 0 : m4;
      d5[i5] = m5 > -1e-20 && m5 < 1e-20 ? 0 : m5;
      d6[i6] = m6 > -1e-20 && m6 < 1e-20 ? 0 : m6;
      d7[i7] = m7 > -1e-20 && m7 < 1e-20 ? 0 : m7;

      if (++i0 >= l0) i0 = 0;
      if (++i1 >= l1) i1 = 0;
      if (++i2 >= l2) i2 = 0;
      if (++i3 >= l3) i3 = 0;
      if (++i4 >= l4) i4 = 0;
      if (++i5 >= l5) i5 = 0;
      if (++i6 >= l6) i6 = 0;
      if (++i7 >= l7) i7 = 0;

      const fdnL = (lp0 + lp2 - lp4 + lp6) * 0.5;
      const fdnR = (lp1 - lp3 + lp5 + lp7) * 0.5;

      dstL[s] = erSumL * erWet + fdnL * fdnWet;
      dstR[s] = erSumR * erWet + fdnR * fdnWet;
    }

    // Store hoisted state back once per block + flush denormals
    this.preWrite = wIdx;
    this.preDelaySamples = preDelay;
    this.erWet = erWet;
    this.erPan = erPan;
    this.cachedErGainL = erGainL;
    this.cachedErGainR = erGainR;
    this.cachedErPan = cachedErPan;
    this.fdnWet = fdnWet;
    this.damping = damp;

    this.delayIdx[0] = i0;
    this.delayIdx[1] = i1;
    this.delayIdx[2] = i2;
    this.delayIdx[3] = i3;
    this.delayIdx[4] = i4;
    this.delayIdx[5] = i5;
    this.delayIdx[6] = i6;
    this.delayIdx[7] = i7;

    this.lpState[0] = flushDenormal(lp0);
    this.lpState[1] = flushDenormal(lp1);
    this.lpState[2] = flushDenormal(lp2);
    this.lpState[3] = flushDenormal(lp3);
    this.lpState[4] = flushDenormal(lp4);
    this.lpState[5] = flushDenormal(lp5);
    this.lpState[6] = flushDenormal(lp6);
    this.lpState[7] = flushDenormal(lp7);

    this.feedback[0] = f0;
    this.feedback[1] = f1;
    this.feedback[2] = f2;
    this.feedback[3] = f3;
    this.feedback[4] = f4;
    this.feedback[5] = f5;
    this.feedback[6] = f6;
    this.feedback[7] = f7;

    // Block-level output tone shaping (zero per-sample method calls / zero boxed doubles)
    this.outLpL.processBlock(dstL, count);
    this.outHpL.processBlock(dstL, count);
    this.outLpR.processBlock(dstR, count);
    this.outHpR.processBlock(dstR, count);

    if (accumulate) {
      for (let s = 0; s < count; s++) {
        outL[s] = outL[s]! + dstL[s]!;
        outR[s] = outR[s]! + dstR[s]!;
      }
    }
  }
}

const CABIN_BASE_DELAYS = [149, 211, 277, 353] as const;

/**
 * 4-channel damped cabin resonator (RT60 ~ 0.09 s closed, halved on open-top vanquish)
 * with 120–450 Hz cockpit warmth and block-level filtering.
 */
export class CabinResonator {
  private readonly d0: Float32Array;
  private readonly d1: Float32Array;
  private readonly d2: Float32Array;
  private readonly d3: Float32Array;
  private readonly delays: readonly Float32Array[];
  private readonly lens = new Int32Array(4);
  private readonly idx = new Int32Array(4);
  private readonly lpState = new Float64Array(4);
  private readonly fb = new Float64Array(4);
  private readonly warmL: SmoothedBiquad;
  private readonly warmR: SmoothedBiquad;
  private scratchL: Float32Array;
  private scratchR: Float32Array;
  private wet = 0.28;

  constructor(private readonly sampleRate: number, initialBlockSize = 128) {
    const scale = sampleRate / 48_000;
    const bufs: Float32Array[] = [];
    for (let i = 0; i < 4; i++) {
      const len = Math.max(32, Math.round(CABIN_BASE_DELAYS[i]! * scale));
      this.lens[i] = len;
      bufs.push(new Float32Array(len));
    }
    this.d0 = bufs[0]!;
    this.d1 = bufs[1]!;
    this.d2 = bufs[2]!;
    this.d3 = bufs[3]!;
    this.delays = bufs;

    this.warmL = new SmoothedBiquad('peaking', sampleRate, 240, 0.8, 3.5, 0.02);
    this.warmR = new SmoothedBiquad('peaking', sampleRate, 240, 0.8, 3.5, 0.02);
    this.scratchL = new Float32Array(initialBlockSize);
    this.scratchR = new Float32Array(initialBlockSize);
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

  hasSubnormalState(): boolean {
    if (this.warmL.hasSubnormalState() || this.warmR.hasSubnormalState()) return true;
    for (let i = 0; i < 4; i++) {
      if (isSubnormalNumber(this.lpState[i]!)) return true;
      const buf = this.delays[i]!;
      for (let j = 0; j < buf.length; j++) {
        const v = buf[j]!;
        if (v !== 0 && Math.abs(v) < SUBNORMAL_F32) return true;
      }
    }
    return false;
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
    count = inL.length,
  ): void {
    if (accumulate && count > this.scratchL.length) {
      this.scratchL = new Float32Array(count);
      this.scratchR = new Float32Array(count);
    }
    const dstL = accumulate ? this.scratchL : outL;
    const dstR = accumulate ? this.scratchR : outR;

    const damp = 0.1;
    const omd = 1 - damp;
    const d0 = this.d0;
    const d1 = this.d1;
    const d2 = this.d2;
    const d3 = this.d3;
    const l0 = this.lens[0]!;
    const l1 = this.lens[1]!;
    const l2 = this.lens[2]!;
    const l3 = this.lens[3]!;
    let i0 = this.idx[0]!;
    let i1 = this.idx[1]!;
    let i2 = this.idx[2]!;
    let i3 = this.idx[3]!;
    let r0 = this.lpState[0]!;
    let r1 = this.lpState[1]!;
    let r2 = this.lpState[2]!;
    let r3 = this.lpState[3]!;
    const f0 = this.fb[0]!;
    const f1 = this.fb[1]!;
    const f2 = this.fb[2]!;
    const f3 = this.fb[3]!;
    const wetScale = 0.7071 * this.wet;

    for (let s = 0; s < count; s++) {
      r0 = omd * d0[i0]! + damp * r0;
      r1 = omd * d1[i1]! + damp * r1;
      r2 = omd * d2[i2]! + damp * r2;
      r3 = omd * d3[i3]! + damp * r3;

      const m0 = (r0 + r1 + r2 + r3) * HADAMARD_4_SCALE;
      const m1 = (r0 - r1 + r2 - r3) * HADAMARD_4_SCALE;
      const m2 = (r0 + r1 - r2 - r3) * HADAMARD_4_SCALE;
      const m3 = (r0 - r1 - r2 + r3) * HADAMARD_4_SCALE;

      const rawL = inL[s]!;
      const rawR = inR[s]!;
      const xL = (rawL - rawL === 0 ? rawL : 0) * 0.5;
      const xR = (rawR - rawR === 0 ? rawR : 0) * 0.5;

      const n0 = m0 * f0 + xL;
      const n1 = m1 * f1 + xR;
      const n2 = m2 * f2 + xL;
      const n3 = m3 * f3 - xR;

      d0[i0] = n0 > -1e-20 && n0 < 1e-20 ? 0 : n0;
      d1[i1] = n1 > -1e-20 && n1 < 1e-20 ? 0 : n1;
      d2[i2] = n2 > -1e-20 && n2 < 1e-20 ? 0 : n2;
      d3[i3] = n3 > -1e-20 && n3 < 1e-20 ? 0 : n3;

      if (++i0 >= l0) i0 = 0;
      if (++i1 >= l1) i1 = 0;
      if (++i2 >= l2) i2 = 0;
      if (++i3 >= l3) i3 = 0;

      dstL[s] = (r0 + r2) * wetScale;
      dstR[s] = (r1 - r3) * wetScale;
    }

    this.idx[0] = i0;
    this.idx[1] = i1;
    this.idx[2] = i2;
    this.idx[3] = i3;
    this.lpState[0] = flushDenormal(r0);
    this.lpState[1] = flushDenormal(r1);
    this.lpState[2] = flushDenormal(r2);
    this.lpState[3] = flushDenormal(r3);

    this.warmL.processBlock(dstL, count);
    this.warmR.processBlock(dstR, count);

    if (accumulate) {
      for (let s = 0; s < count; s++) {
        outL[s] = outL[s]! + dstL[s]!;
        outR[s] = outR[s]! + dstR[s]!;
      }
    }
  }
}
