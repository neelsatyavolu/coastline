/** Pure-TS DSP building blocks: NaN-safe helpers, Noise, SmoothedBiquad (TPT SVF), 2x ADAA OversampledSaturator, DelayLine, EnvelopeFollower. */

const DENORMAL_FLOOR = 1e-20;
const SUBNORMAL_F64 = 2.2250738585072014e-308;
const SUB_BLOCK = 16;

export function finiteOr(x: number, fallback: number): number {
  return x - x === 0 ? x : fallback;
}

export function clamp(x: number, lo: number, hi: number): number {
  if (x - x !== 0) return lo;
  return x < lo ? lo : x > hi ? hi : x;
}

export function clamp01(x: number): number {
  if (x - x !== 0) return 0;
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function dbToGain(db: number): number {
  if (db === -Infinity) return 0;
  if (db - db !== 0) return 1;
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return 20 * Math.log10(Math.max(gain - gain === 0 ? gain : 0, 1e-12));
}

export function flushDenormal(x: number): number {
  return x > -DENORMAL_FLOOR && x < DENORMAL_FLOOR ? 0 : x;
}

export function isSubnormalNumber(x: number): boolean {
  return x !== 0 && Math.abs(x) < SUBNORMAL_F64;
}

/** Fast deterministic xorshift32 PRNG for worklet-safe noise. */
export class Noise {
  private state: number;

  constructor(seed = 0x2545f491) {
    this.state = seed | 1;
  }

  /** Uniform white noise in [-1, 1). */
  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x;
    return x / 2147483648;
  }

  /** Uniform value in [0, 1). */
  unit(): number {
    return (this.next() + 1) * 0.5;
  }
}

export type BiquadKind =
  | 'lowpass'
  | 'highpass'
  | 'bandpass'
  | 'lowshelf'
  | 'highshelf'
  | 'peaking';

// Float64Array indices for SmoothedBiquad state (zero HeapNumber boxing on updates)
const S_FREQ = 0;
const S_LOGF = 1;
const S_TLOGF = 2;
const S_Q = 3;
const S_TQ = 4;
const S_GDB = 5;
const S_TGDB = 6;
const S_A1 = 7;
const S_A2 = 8;
const S_A3 = 9;
const S_M0 = 10;
const S_M1 = 11;
const S_M2 = 12;
const S_IC1 = 13;
const S_IC2 = 14;

/**
 * Click-free smoothed filter built on Cytomic TPT SVF topology.
 * Stores all mutable float state in a Float64Array and updates coefficients at 16-sample
 * sub-block granularity in processBlockTo() for zero allocations even under continuous modulation.
 */
export class SmoothedBiquad {
  private readonly st = new Float64Array(15);
  private readonly kindCode: number;
  private readonly smoothCoeff: number;
  private readonly subSmoothCoeff: number;
  private dirty = false;

  constructor(
    kind: BiquadKind,
    private readonly sampleRate: number,
    frequency: number,
    q = 0.70710678,
    gainDb = 0,
    smoothSeconds = 0.015,
  ) {
    this.kindCode =
      kind === 'lowpass' ? 0 : kind === 'highpass' ? 1 : kind === 'bandpass' ? 2 : kind === 'peaking' ? 3 : kind === 'lowshelf' ? 4 : 5;
    const f = clamp(frequency, 10, sampleRate * 0.45);
    const qClamped = clamp(q, 0.1, 20);
    const gDb = clamp(gainDb, -48, 48);
    const s = this.st;
    s[S_FREQ] = f;
    s[S_LOGF] = Math.log(f);
    s[S_TLOGF] = s[S_LOGF]!;
    s[S_Q] = qClamped;
    s[S_TQ] = qClamped;
    s[S_GDB] = gDb;
    s[S_TGDB] = gDb;
    this.smoothCoeff = smoothSeconds > 0 ? 1 - Math.exp(-1 / (smoothSeconds * sampleRate)) : 1;
    this.subSmoothCoeff = smoothSeconds > 0 ? 1 - Math.exp(-SUB_BLOCK / (smoothSeconds * sampleRate)) : 1;
    this.recompute();
  }

  setTarget(frequency: number, q = this.st[S_TQ]!, gainDb = this.st[S_TGDB]!): void {
    const f = clamp(frequency, 10, this.sampleRate * 0.45);
    const nextLog = Math.log(f);
    const nextQ = clamp(q, 0.1, 20);
    const nextG = clamp(gainDb, -48, 48);
    const s = this.st;
    if (
      Math.abs(nextLog - s[S_TLOGF]!) < 1e-6 &&
      Math.abs(nextQ - s[S_TQ]!) < 1e-6 &&
      Math.abs(nextG - s[S_TGDB]!) < 1e-6
    ) {
      return;
    }
    s[S_TLOGF] = nextLog;
    s[S_TQ] = nextQ;
    s[S_TGDB] = nextG;
    this.dirty = true;
  }

  /** Zero-float-arg target update reading [freq, q, gainDb] from a Float64Array slot. */
  setTargetFrom(buf: Float64Array, offset: number, hasGain = false): void {
    const rawF = buf[offset]!;
    const maxF = this.sampleRate * 0.45;
    const f = rawF - rawF === 0 ? (rawF < 10 ? 10 : rawF > maxF ? maxF : rawF) : 10;
    const nextLog = Math.log(f);
    const rawQ = buf[offset + 1]!;
    const nextQ = rawQ - rawQ === 0 ? (rawQ < 0.1 ? 0.1 : rawQ > 20 ? 20 : rawQ) : 0.7071;
    const s = this.st;
    let nextG = s[S_TGDB]!;
    if (hasGain) {
      const rawG = buf[offset + 2]!;
      nextG = rawG - rawG === 0 ? (rawG < -48 ? -48 : rawG > 48 ? 48 : rawG) : 0;
    }
    if (
      Math.abs(nextLog - s[S_TLOGF]!) < 1e-6 &&
      Math.abs(nextQ - s[S_TQ]!) < 1e-6 &&
      Math.abs(nextG - s[S_TGDB]!) < 1e-6
    ) {
      return;
    }
    s[S_TLOGF] = nextLog;
    s[S_TQ] = nextQ;
    s[S_TGDB] = nextG;
    this.dirty = true;
  }

  snap(frequency: number, q = this.st[S_TQ]!, gainDb = this.st[S_TGDB]!): void {
    const f = clamp(frequency, 10, this.sampleRate * 0.45);
    const qClamped = clamp(q, 0.1, 20);
    const gDb = clamp(gainDb, -48, 48);
    const s = this.st;
    s[S_FREQ] = f;
    s[S_LOGF] = Math.log(f);
    s[S_TLOGF] = s[S_LOGF]!;
    s[S_Q] = qClamped;
    s[S_TQ] = qClamped;
    s[S_GDB] = gDb;
    s[S_TGDB] = gDb;
    this.recompute();
    this.dirty = false;
  }

  reset(): void {
    this.st[S_IC1] = 0;
    this.st[S_IC2] = 0;
  }

  hasSubnormalState(): boolean {
    return isSubnormalNumber(this.st[S_IC1]!) || isSubnormalNumber(this.st[S_IC2]!);
  }

  private recompute(): void {
    const s = this.st;
    const baseG = Math.tan((Math.PI * s[S_FREQ]!) / this.sampleRate);
    let g = baseG;
    let k = 1 / s[S_Q]!;
    const kc = this.kindCode;

    if (kc === 0) {
      s[S_M0] = 0; s[S_M1] = 0; s[S_M2] = 1;
    } else if (kc === 1) {
      s[S_M0] = 1; s[S_M1] = -k; s[S_M2] = -1;
    } else if (kc === 2) {
      s[S_M0] = 0; s[S_M1] = k; s[S_M2] = 0;
    } else if (kc === 3) {
      const A = Math.pow(10, s[S_GDB]! * 0.025);
      k = 1 / (s[S_Q]! * A);
      s[S_M0] = 1; s[S_M1] = k * (A * A - 1); s[S_M2] = 0;
    } else if (kc === 4) {
      const A = Math.pow(10, s[S_GDB]! * 0.025);
      g = baseG / Math.sqrt(A);
      s[S_M0] = 1; s[S_M1] = k * (A - 1); s[S_M2] = A * A - 1;
    } else {
      const A = Math.pow(10, s[S_GDB]! * 0.025);
      g = baseG * Math.sqrt(A);
      s[S_M0] = A * A; s[S_M1] = k * (1 - A) * A; s[S_M2] = 1 - A * A;
    }

    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    s[S_A1] = a1;
    s[S_A2] = a2;
    s[S_A3] = g * a2;
  }

  private stepSmooth(coeff: number): void {
    const s = this.st;
    const dlf = s[S_TLOGF]! - s[S_LOGF]!;
    const dq = s[S_TQ]! - s[S_Q]!;
    const dg = s[S_TGDB]! - s[S_GDB]!;
    if (Math.abs(dlf) < 1e-4 && Math.abs(dq) < 1e-4 && Math.abs(dg) < 1e-3) {
      s[S_LOGF] = s[S_TLOGF]!;
      s[S_FREQ] = Math.exp(s[S_LOGF]!);
      s[S_Q] = s[S_TQ]!;
      s[S_GDB] = s[S_TGDB]!;
      this.dirty = false;
    } else {
      s[S_LOGF] = s[S_LOGF]! + dlf * coeff;
      s[S_FREQ] = Math.exp(s[S_LOGF]!);
      s[S_Q] = s[S_Q]! + dq * coeff;
      s[S_GDB] = s[S_GDB]! + dg * coeff;
    }
    this.recompute();
  }

  run(input: number): number {
    if (this.dirty) this.stepSmooth(this.smoothCoeff);
    const s = this.st;
    const x = input - input === 0 ? input : 0;
    const ic1 = s[S_IC1]!;
    const ic2 = s[S_IC2]!;
    const v3 = x - ic2;
    const v1 = s[S_A1]! * ic1 + s[S_A2]! * v3;
    const v2 = ic2 + s[S_A2]! * ic1 + s[S_A3]! * v3;
    s[S_IC1] = flushDenormal(2 * v1 - ic1);
    s[S_IC2] = flushDenormal(2 * v2 - ic2);
    return s[S_M0]! * x + s[S_M1]! * v1 + s[S_M2]! * v2;
  }

  /** In-place zero-allocation block filter with hoisted locals and end-of-block denormal flush. */
  processBlock(buf: Float32Array, count = buf.length): void {
    this.processBlockTo(buf, buf, count);
  }

  /** Zero-allocation block filter using 16-sample sub-block coefficient updates when smoothing. */
  processBlockTo(inBuf: Float32Array, outBuf: Float32Array, count = inBuf.length): void {
    const s = this.st;
    let ic1 = s[S_IC1]! - s[S_IC1]! === 0 ? s[S_IC1]! : 0;
    let ic2 = s[S_IC2]! - s[S_IC2]! === 0 ? s[S_IC2]! : 0;

    if (!this.dirty) {
      const a1 = s[S_A1]!, a2 = s[S_A2]!, a3 = s[S_A3]!;
      const m0 = s[S_M0]!, m1 = s[S_M1]!, m2 = s[S_M2]!;
      for (let i = 0; i < count; i++) {
        const raw = inBuf[i]!;
        const x = raw - raw === 0 ? raw : 0;
        const v3 = x - ic2;
        const v1 = a1 * ic1 + a2 * v3;
        const v2 = ic2 + a2 * ic1 + a3 * v3;
        ic1 = 2 * v1 - ic1;
        ic2 = 2 * v2 - ic2;
        outBuf[i] = m0 * x + m1 * v1 + m2 * v2;
      }
    } else {
      const subC = this.subSmoothCoeff;
      for (let start = 0; start < count; start += SUB_BLOCK) {
        if (this.dirty) this.stepSmooth(subC);
        const end = start + SUB_BLOCK < count ? start + SUB_BLOCK : count;
        const a1 = s[S_A1]!, a2 = s[S_A2]!, a3 = s[S_A3]!;
        const m0 = s[S_M0]!, m1 = s[S_M1]!, m2 = s[S_M2]!;
        for (let i = start; i < end; i++) {
          const raw = inBuf[i]!;
          const x = raw - raw === 0 ? raw : 0;
          const v3 = x - ic2;
          const v1 = a1 * ic1 + a2 * v3;
          const v2 = ic2 + a2 * ic1 + a3 * v3;
          ic1 = 2 * v1 - ic1;
          ic2 = 2 * v2 - ic2;
          outBuf[i] = m0 * x + m1 * v1 + m2 * v2;
        }
      }
    }

    s[S_IC1] = flushDenormal(ic1);
    s[S_IC2] = flushDenormal(ic2);
  }
}

/** Modified Bessel function I0(x) for exact Kaiser FIR design. */
export function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const halfX = x * 0.5;
  for (let k = 1; k <= 20; k++) {
    term *= (halfX / k) * (halfX / k);
    sum += term;
    if (term < 1e-14 * sum) break;
  }
  return sum;
}

const HB_PAIRS = 10;
const HB_HALF = HB_PAIRS * 2 - 1;
const HB_ODD_TAPS: Float64Array = (() => {
  const taps = new Float64Array(HB_PAIRS);
  const beta = 7.4;
  const denom = besselI0(beta);
  for (let j = 0; j < HB_PAIRS; j++) {
    const k = 2 * j + 1;
    const sinc = Math.sin(Math.PI * k * 0.5) / (Math.PI * k);
    const ratio = k / HB_HALF;
    const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - ratio * ratio))) / denom;
    taps[j] = sinc * win;
  }
  return taps;
})();

function lnCosh(x: number): number {
  const ax = Math.abs(x);
  return ax + Math.log1p(Math.exp(-2 * ax)) - Math.LN2;
}

/**
 * 2x-oversampled asymmetric tanh waveshaper combining a 39-tap Kaiser half-band
 * linear-phase interpolator/decimator with 1st-order ADAA on the 2x nonlinearity.
 */
export class OversampledSaturator {
  private readonly upBuf = new Float32Array(HB_PAIRS * 2);
  private upIdx = 0;
  private readonly decEven = new Float32Array(HB_PAIRS * 2);
  private readonly decOdd = new Float32Array(HB_PAIRS * 2);
  private decIdx = 0;
  private readonly state = new Float64Array(5); // 0:drive, 1:asym, 2:dcOffset, 3:prevX, 4:prevF

  constructor(drive = 2.0, asymmetry = 0.1) {
    const d = clamp(drive, 0.01, 20);
    const a = clamp(asymmetry, -0.8, 0.8);
    this.state[0] = d;
    this.state[1] = a;
    this.state[2] = Math.tanh(d * a);
    this.state[3] = d * a;
    this.state[4] = lnCosh(d * a);
  }

  setParams(drive: number, asymmetry = this.state[1]!): void {
    const d = clamp(drive, 0.01, 20);
    const a = clamp(asymmetry, -0.8, 0.8);
    this.state[0] = d;
    this.state[1] = a;
    this.state[2] = Math.tanh(d * a);
  }

  /** Zero-float-arg parameter update reading [drive, asymmetry] from a Float64Array slot. */
  setParamsFrom(buf: Float64Array, offset: number): void {
    const rawD = buf[offset]!;
    const d = rawD - rawD === 0 ? (rawD < 0.01 ? 0.01 : rawD > 20 ? 20 : rawD) : 1;
    const rawA = buf[offset + 1]!;
    const a = rawA - rawA === 0 ? (rawA < -0.8 ? -0.8 : rawA > 0.8 ? 0.8 : rawA) : 0;
    const st = this.state;
    if (Math.abs(d - st[0]!) < 1e-6 && Math.abs(a - st[1]!) < 1e-6) return;
    st[0] = d;
    st[1] = a;
    st[2] = Math.tanh(d * a);
  }

  reset(): void {
    this.upBuf.fill(0);
    this.decEven.fill(0);
    this.decOdd.fill(0);
    this.upIdx = 0;
    this.decIdx = 0;
    const x0 = this.state[0]! * this.state[1]!;
    this.state[3] = x0;
    this.state[4] = lnCosh(x0);
  }

  private shapeAdaa(u: number): number {
    const st = this.state;
    const x = st[0]! * (u + st[1]!);
    const f = lnCosh(x);
    const dx = x - st[3]!;
    const y = Math.abs(dx) > 1e-4 ? (f - st[4]!) / dx : Math.tanh(0.5 * (x + st[3]!));
    st[3] = x;
    st[4] = f;
    return y - st[2]!;
  }

  process(input: number): number {
    const ringLen = HB_PAIRS * 2;
    const safeIn = input - input === 0 ? input : 0;
    this.upBuf[this.upIdx] = safeIn;

    const center = (this.upIdx - HB_PAIRS + 1 + ringLen) % ringLen;
    const uEven = this.upBuf[center]!;
    let uOdd = 0;
    for (let j = 0; j < HB_PAIRS; j++) {
      const idxPos = (center + 1 + j) % ringLen;
      const idxNeg = (center - j + ringLen) % ringLen;
      uOdd += HB_ODD_TAPS[j]! * (this.upBuf[idxPos]! + this.upBuf[idxNeg]!);
    }
    uOdd *= 2;
    this.upIdx = (this.upIdx + 1) % ringLen;

    const sEven = this.shapeAdaa(uEven);
    const sOdd = this.shapeAdaa(uOdd);
    this.decEven[this.decIdx] = sEven;
    this.decOdd[this.decIdx] = sOdd;

    const dCenter = (this.decIdx - HB_PAIRS + 1 + ringLen) % ringLen;
    let out = 0.5 * this.decEven[dCenter]!;
    for (let j = 0; j < HB_PAIRS; j++) {
      const idxPos = (dCenter + j) % ringLen;
      const idxNeg = (dCenter - 1 - j + ringLen) % ringLen;
      out += HB_ODD_TAPS[j]! * (this.decOdd[idxPos]! + this.decOdd[idxNeg]!);
    }
    this.decIdx = (this.decIdx + 1) % ringLen;
    return out;
  }

  /** Zero-allocation in-place block saturation with fully inlined 2x Kaiser FIR + ADAA. */
  processBlock(buf: Float32Array, count = buf.length): void {
    const ringLen = HB_PAIRS * 2;
    const upBuf = this.upBuf;
    const decEven = this.decEven;
    const decOdd = this.decOdd;
    const taps = HB_ODD_TAPS;
    const st = this.state;
    const drive = st[0]!;
    const asym = st[1]!;
    const dcOff = st[2]!;
    let prevX = st[3]!;
    let prevF = st[4]!;
    let upIdx = this.upIdx;
    let decIdx = this.decIdx;

    for (let i = 0; i < count; i++) {
      const raw = buf[i]!;
      upBuf[upIdx] = raw - raw === 0 ? raw : 0;

      const center = (upIdx - HB_PAIRS + 1 + ringLen) % ringLen;
      const uEven = upBuf[center]!;
      let uOdd = 0;
      for (let j = 0; j < HB_PAIRS; j++) {
        uOdd += taps[j]! * (upBuf[(center + 1 + j) % ringLen]! + upBuf[(center - j + ringLen) % ringLen]!);
      }
      uOdd *= 2;
      upIdx = (upIdx + 1) % ringLen;

      // 1st-order ADAA on uEven
      const xE = drive * (uEven + asym);
      const axE = xE < 0 ? -xE : xE;
      const fE = axE + Math.log1p(Math.exp(-2 * axE)) - Math.LN2;
      const dxE = xE - prevX;
      const sEven = (dxE > 1e-4 || dxE < -1e-4 ? (fE - prevF) / dxE : Math.tanh(0.5 * (xE + prevX))) - dcOff;
      prevX = xE;
      prevF = fE;

      // 1st-order ADAA on uOdd
      const xO = drive * (uOdd + asym);
      const axO = xO < 0 ? -xO : xO;
      const fO = axO + Math.log1p(Math.exp(-2 * axO)) - Math.LN2;
      const dxO = xO - prevX;
      const sOdd = (dxO > 1e-4 || dxO < -1e-4 ? (fO - prevF) / dxO : Math.tanh(0.5 * (xO + prevX))) - dcOff;
      prevX = xO;
      prevF = fO;

      decEven[decIdx] = sEven;
      decOdd[decIdx] = sOdd;

      const dCenter = (decIdx - HB_PAIRS + 1 + ringLen) % ringLen;
      let out = 0.5 * decEven[dCenter]!;
      for (let j = 0; j < HB_PAIRS; j++) {
        out += taps[j]! * (decOdd[(dCenter + j) % ringLen]! + decOdd[(dCenter - 1 - j + ringLen) % ringLen]!);
      }
      decIdx = (decIdx + 1) % ringLen;
      buf[i] = out;
    }

    st[3] = prevX;
    st[4] = prevF;
    this.upIdx = upIdx;
    this.decIdx = decIdx;
  }
}

/** Fractional linear-interpolated circular delay line (power-of-two capacity). */
export class DelayLine {
  readonly buf: Float32Array;
  readonly mask: number;
  writeIdx = 0;

  constructor(maxSamples: number) {
    let cap = 16;
    while (cap < maxSamples + 4) cap <<= 1;
    this.buf = new Float32Array(cap);
    this.mask = cap - 1;
  }

  reset(): void {
    this.buf.fill(0);
    this.writeIdx = 0;
  }

  push(sample: number): void {
    this.buf[this.writeIdx] = sample - sample === 0 ? sample : 0;
    this.writeIdx = (this.writeIdx + 1) & this.mask;
  }

  read(delaySamples: number): number {
    const d = clamp(delaySamples, 0, this.mask - 2);
    const dInt = Math.floor(d);
    const frac = d - dInt;
    const idx0 = (this.writeIdx - 1 - dInt) & this.mask;
    const idx1 = (idx0 - 1) & this.mask;
    const s0 = this.buf[idx0]!;
    const s1 = this.buf[idx1]!;
    return s0 + (s1 - s0) * frac;
  }
}

/** Smooth asymmetric attack/release envelope follower (times defined as ~95% settling). */
export class EnvelopeFollower {
  private readonly val = new Float64Array(1);
  readonly atkCoeff: number;
  readonly relCoeff: number;

  constructor(sampleRate: number, attackSeconds: number, releaseSeconds: number) {
    this.atkCoeff = attackSeconds > 0 ? 1 - Math.exp(-3 / (attackSeconds * sampleRate)) : 1;
    this.relCoeff = releaseSeconds > 0 ? 1 - Math.exp(-3 / (releaseSeconds * sampleRate)) : 1;
  }

  get current(): number {
    return this.val[0]!;
  }

  reset(initial = 0): void {
    this.val[0] = initial - initial === 0 ? initial : 0;
  }

  flush(): void {
    const v = this.val[0]!;
    this.val[0] = flushDenormal(v - v === 0 ? v : 0);
  }

  hasSubnormalState(): boolean {
    return isSubnormalNumber(this.val[0]!);
  }

  step(target: number): number {
    const t = target - target === 0 ? target : 0;
    const cur = this.val[0]!;
    const next = cur + (t - cur) * (t > cur ? this.atkCoeff : this.relCoeff);
    this.val[0] = flushDenormal(next);
    return this.val[0]!;
  }
}
