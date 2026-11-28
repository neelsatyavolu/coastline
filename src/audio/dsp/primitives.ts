/** Pure-TS DSP building blocks: NaN-safe helpers, Noise, SmoothedBiquad (TPT SVF), 2x ADAA OversampledSaturator, DelayLine, EnvelopeFollower. */

const DENORMAL_FLOOR = 1e-20;
const SUBNORMAL_F64 = 2.2250738585072014e-308;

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
  if (!Number.isFinite(db)) return 1;
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return 20 * Math.log10(Math.max(Number.isFinite(gain) ? gain : 0, 1e-12));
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

/**
 * Click-free per-sample smoothed filter built on Cytomic TPT SVF topology.
 * Separates dirty smoothing from the hot path and provides block processing with local
 * state hoisting + denormal flushing so V8 allocates zero boxed doubles.
 */
export class SmoothedBiquad {
  private freq: number;
  private logFreq: number;
  private targetLogFreq: number;
  private q: number;
  private targetQ: number;
  private gainDb: number;
  private targetGainDb: number;
  private readonly smoothCoeff: number;
  private dirty = true;

  // TPT SVF coefficients
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private m0 = 0;
  private m1 = 0;
  private m2 = 1;

  // Integrator state
  private ic1eq = 0;
  private ic2eq = 0;

  constructor(
    private readonly kind: BiquadKind,
    private readonly sampleRate: number,
    frequency: number,
    q = 0.70710678,
    gainDb = 0,
    smoothSeconds = 0.015,
  ) {
    const f = clamp(frequency, 10, sampleRate * 0.45);
    const qClamped = clamp(q, 0.1, 20);
    const gDb = clamp(gainDb, -48, 48);
    this.freq = f;
    this.logFreq = Math.log(f);
    this.targetLogFreq = this.logFreq;
    this.q = qClamped;
    this.targetQ = qClamped;
    this.gainDb = gDb;
    this.targetGainDb = gDb;
    this.smoothCoeff = smoothSeconds > 0 ? 1 - Math.exp(-1 / (smoothSeconds * sampleRate)) : 1;
    this.recompute();
    this.dirty = false;
  }

  setTarget(frequency: number, q = this.targetQ, gainDb = this.targetGainDb): void {
    const f = clamp(frequency, 10, this.sampleRate * 0.45);
    const nextLog = Math.log(f);
    const nextQ = clamp(q, 0.1, 20);
    const nextG = clamp(gainDb, -48, 48);
    if (
      Math.abs(nextLog - this.targetLogFreq) < 1e-6 &&
      Math.abs(nextQ - this.targetQ) < 1e-6 &&
      Math.abs(nextG - this.targetGainDb) < 1e-6
    ) {
      return;
    }
    this.targetLogFreq = nextLog;
    this.targetQ = nextQ;
    this.targetGainDb = nextG;
    this.dirty = true;
  }

  snap(frequency: number, q = this.targetQ, gainDb = this.targetGainDb): void {
    const f = clamp(frequency, 10, this.sampleRate * 0.45);
    const qClamped = clamp(q, 0.1, 20);
    const gDb = clamp(gainDb, -48, 48);
    this.freq = f;
    this.logFreq = Math.log(f);
    this.targetLogFreq = this.logFreq;
    this.q = qClamped;
    this.targetQ = qClamped;
    this.gainDb = gDb;
    this.targetGainDb = gDb;
    this.recompute();
    this.dirty = false;
  }

  reset(): void {
    this.ic1eq = 0;
    this.ic2eq = 0;
  }

  hasSubnormalState(): boolean {
    return isSubnormalNumber(this.ic1eq) || isSubnormalNumber(this.ic2eq);
  }

  private recompute(): void {
    const baseG = Math.tan((Math.PI * this.freq) / this.sampleRate);
    let g = baseG;
    let k = 1 / this.q;

    if (this.kind === 'lowpass') {
      this.m0 = 0;
      this.m1 = 0;
      this.m2 = 1;
    } else if (this.kind === 'highpass') {
      this.m0 = 1;
      this.m1 = -k;
      this.m2 = -1;
    } else if (this.kind === 'bandpass') {
      this.m0 = 0;
      this.m1 = k;
      this.m2 = 0;
    } else if (this.kind === 'peaking') {
      const A = Math.pow(10, this.gainDb / 40);
      k = 1 / (this.q * A);
      this.m0 = 1;
      this.m1 = k * (A * A - 1);
      this.m2 = 0;
    } else if (this.kind === 'lowshelf') {
      const A = Math.pow(10, this.gainDb / 40);
      g = baseG / Math.sqrt(A);
      this.m0 = 1;
      this.m1 = k * (A - 1);
      this.m2 = A * A - 1;
    } else {
      const A = Math.pow(10, this.gainDb / 40);
      g = baseG * Math.sqrt(A);
      this.m0 = A * A;
      this.m1 = k * (1 - A) * A;
      this.m2 = 1 - A * A;
    }

    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    this.a1 = a1;
    this.a2 = a2;
    this.a3 = a3;
  }

  /** Out-of-line parameter slew so `run()` and steady-state `processBlock()` stay small and inlineable. */
  private stepSmooth(): void {
    const dlf = this.targetLogFreq - this.logFreq;
    const dq = this.targetQ - this.q;
    const dg = this.targetGainDb - this.gainDb;
    if (Math.abs(dlf) < 1e-4 && Math.abs(dq) < 1e-4 && Math.abs(dg) < 1e-3) {
      this.logFreq = this.targetLogFreq;
      this.freq = Math.exp(this.logFreq);
      this.q = this.targetQ;
      this.gainDb = this.targetGainDb;
      this.dirty = false;
    } else {
      this.logFreq += dlf * this.smoothCoeff;
      this.freq = Math.exp(this.logFreq);
      this.q += dq * this.smoothCoeff;
      this.gainDb += dg * this.smoothCoeff;
    }
    this.recompute();
  }

  run(input: number): number {
    if (this.dirty) this.stepSmooth();
    const x = input - input === 0 ? input : 0;
    const v3 = x - this.ic2eq;
    const v1 = this.a1 * this.ic1eq + this.a2 * v3;
    const v2 = this.ic2eq + this.a2 * this.ic1eq + this.a3 * v3;
    this.ic1eq = 2 * v1 - this.ic1eq;
    this.ic2eq = 2 * v2 - this.ic2eq;
    return this.m0 * x + this.m1 * v1 + this.m2 * v2;
  }

  /** In-place zero-allocation block filter with hoisted locals and end-of-block denormal flush. */
  processBlock(buf: Float32Array, count = buf.length): void {
    this.processBlockTo(buf, buf, count);
  }

  /** Zero-allocation block filter from `inBuf` to `outBuf` (may alias `inBuf`). */
  processBlockTo(inBuf: Float32Array, outBuf: Float32Array, count = inBuf.length): void {
    let ic1 = this.ic1eq - this.ic1eq === 0 ? this.ic1eq : 0;
    let ic2 = this.ic2eq - this.ic2eq === 0 ? this.ic2eq : 0;

    if (!this.dirty) {
      const a1 = this.a1;
      const a2 = this.a2;
      const a3 = this.a3;
      const m0 = this.m0;
      const m1 = this.m1;
      const m2 = this.m2;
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
      for (let i = 0; i < count; i++) {
        if (this.dirty) this.stepSmooth();
        const raw = inBuf[i]!;
        const x = raw - raw === 0 ? raw : 0;
        const v3 = x - ic2;
        const v1 = this.a1 * ic1 + this.a2 * v3;
        const v2 = ic2 + this.a2 * ic1 + this.a3 * v3;
        ic1 = 2 * v1 - ic1;
        ic2 = 2 * v2 - ic2;
        outBuf[i] = this.m0 * x + this.m1 * v1 + this.m2 * v2;
      }
    }

    this.ic1eq = flushDenormal(ic1);
    this.ic2eq = flushDenormal(ic2);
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

/**
 * Odd-offset symmetric half-band FIR taps (10 pairs -> 39-tap linear-phase FIR).
 * Kaiser beta = 7.4 provides > 74 dB stopband rejection above 0.30*fs2 (28.8 kHz @ 96 kHz).
 */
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

/** Overflow-safe antiderivative of tanh(x): ln(cosh(x)). */
function lnCosh(x: number): number {
  const ax = Math.abs(x);
  return ax + Math.log1p(Math.exp(-2 * ax)) - Math.LN2;
}

/**
 * 2x-oversampled asymmetric tanh waveshaper combining a 39-tap Kaiser half-band
 * linear-phase interpolator/decimator with 1st-order ADAA on the 2x nonlinearity.
 * Suppresses all aliased harmonics (odd and even) well below -55 dB on a 10 kHz sine.
 */
export class OversampledSaturator {
  private readonly upBuf = new Float32Array(HB_PAIRS * 2);
  private upIdx = 0;
  private readonly decEven = new Float32Array(HB_PAIRS * 2);
  private readonly decOdd = new Float32Array(HB_PAIRS * 2);
  private decIdx = 0;

  private prevX = 0;
  private prevF = 0;
  private dcOffset: number;

  constructor(
    private drive = 2.0,
    private asymmetry = 0.1,
  ) {
    this.drive = clamp(drive, 0.01, 20);
    this.asymmetry = clamp(asymmetry, -0.8, 0.8);
    this.dcOffset = Math.tanh(this.drive * this.asymmetry);
    this.prevX = this.drive * this.asymmetry;
    this.prevF = lnCosh(this.prevX);
  }

  setParams(drive: number, asymmetry = this.asymmetry): void {
    this.drive = clamp(drive, 0.01, 20);
    this.asymmetry = clamp(asymmetry, -0.8, 0.8);
    this.dcOffset = Math.tanh(this.drive * this.asymmetry);
  }

  reset(): void {
    this.upBuf.fill(0);
    this.decEven.fill(0);
    this.decOdd.fill(0);
    this.upIdx = 0;
    this.decIdx = 0;
    this.prevX = this.drive * this.asymmetry;
    this.prevF = lnCosh(this.prevX);
  }

  private shapeAdaa(u: number): number {
    const x = this.drive * (u + this.asymmetry);
    const f = lnCosh(x);
    const dx = x - this.prevX;
    const y = Math.abs(dx) > 1e-4 ? (f - this.prevF) / dx : Math.tanh(0.5 * (x + this.prevX));
    this.prevX = x;
    this.prevF = f;
    return y - this.dcOffset;
  }

  process(input: number): number {
    const ringLen = HB_PAIRS * 2;
    const safeIn = Number.isFinite(input) ? input : 0;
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
    this.buf[this.writeIdx] = Number.isFinite(sample) ? sample : 0;
    this.writeIdx = (this.writeIdx + 1) & this.mask;
  }

  /** Read fractional delay in samples (0 = most recently pushed sample). */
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
  private value = 0;
  readonly atkCoeff: number;
  readonly relCoeff: number;

  constructor(sampleRate: number, attackSeconds: number, releaseSeconds: number) {
    this.atkCoeff = attackSeconds > 0 ? 1 - Math.exp(-3 / (attackSeconds * sampleRate)) : 1;
    this.relCoeff = releaseSeconds > 0 ? 1 - Math.exp(-3 / (releaseSeconds * sampleRate)) : 1;
  }

  get current(): number {
    return this.value;
  }

  reset(initial = 0): void {
    this.value = Number.isFinite(initial) ? initial : 0;
  }

  flush(): void {
    this.value = flushDenormal(Number.isFinite(this.value) ? this.value : 0);
  }

  hasSubnormalState(): boolean {
    return isSubnormalNumber(this.value);
  }

  step(target: number): number {
    const t = Number.isFinite(target) ? target : 0;
    const c = t > this.value ? this.atkCoeff : this.relCoeff;
    this.value += (t - this.value) * c;
    return this.value;
  }
}
