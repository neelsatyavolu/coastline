/** Pure-TS DSP building blocks: Noise, SmoothedBiquad (TPT SVF), 2x OversampledSaturator, DelayLine, EnvelopeFollower. */

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  return 20 * Math.log10(Math.max(gain, 1e-12));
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
 * Unconditionally stable under rapid cutoff/Q modulation with zero zipper noise.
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
  private k = 1.41421356237;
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
    this.freq = f;
    this.logFreq = Math.log(f);
    this.targetLogFreq = this.logFreq;
    this.q = qClamped;
    this.targetQ = qClamped;
    this.gainDb = gainDb;
    this.targetGainDb = gainDb;
    this.smoothCoeff = smoothSeconds > 0 ? 1 - Math.exp(-1 / (smoothSeconds * sampleRate)) : 1;
    this.recompute();
  }

  setTarget(frequency: number, q = this.targetQ, gainDb = this.targetGainDb): void {
    const f = clamp(frequency, 10, this.sampleRate * 0.45);
    this.targetLogFreq = Math.log(f);
    this.targetQ = clamp(q, 0.1, 20);
    this.targetGainDb = gainDb;
    this.dirty = true;
  }

  snap(frequency: number, q = this.targetQ, gainDb = this.targetGainDb): void {
    const f = clamp(frequency, 10, this.sampleRate * 0.45);
    const qClamped = clamp(q, 0.1, 20);
    this.freq = f;
    this.logFreq = Math.log(f);
    this.targetLogFreq = this.logFreq;
    this.q = qClamped;
    this.targetQ = qClamped;
    this.gainDb = gainDb;
    this.targetGainDb = gainDb;
    this.recompute();
    this.dirty = false;
  }

  reset(): void {
    this.ic1eq = 0;
    this.ic2eq = 0;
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
      // Unity peak gain at centre frequency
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
      // highshelf
      const A = Math.pow(10, this.gainDb / 40);
      g = baseG * Math.sqrt(A);
      this.m0 = A * A;
      this.m1 = k * (1 - A) * A;
      this.m2 = 1 - A * A;
    }

    this.k = k;
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    this.a1 = a1;
    this.a2 = a2;
    this.a3 = a3;
  }

  run(input: number): number {
    if (this.dirty) {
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

    const v3 = input - this.ic2eq;
    const v1 = this.a1 * this.ic1eq + this.a2 * v3;
    const v2 = this.ic2eq + this.a2 * this.ic1eq + this.a3 * v3;
    this.ic1eq = 2 * v1 - this.ic1eq;
    this.ic2eq = 2 * v2 - this.ic2eq;

    // Preserve `k` usage for clarity when highpass needs -k*v1 (already baked into m1)
    void this.k;
    return this.m0 * input + this.m1 * v1 + this.m2 * v2;
  }
}

/** Modified Bessel function I0(x) for exact Kaiser half-band FIR design. */
function besselI0(x: number): number {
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
 * Compute odd-offset symmetric half-band FIR taps (N_PAIRS = 10 -> 39-tap linear-phase FIR).
 * Kaiser beta = 7.4 provides > 74 dB stopband rejection above 0.30*fs2 (28.8 kHz @ 96 kHz).
 */
const HB_PAIRS = 10;
const HB_HALF = HB_PAIRS * 2 - 1; // 19 (39 taps: indices -19..+19)
const HB_ODD_TAPS: Float64Array = (() => {
  const taps = new Float64Array(HB_PAIRS);
  const beta = 7.4;
  const denom = besselI0(beta);
  for (let j = 0; j < HB_PAIRS; j++) {
    const k = 2 * j + 1; // 1, 3, 5, ..., 19
    const sinc = Math.sin((Math.PI * k) * 0.5) / (Math.PI * k);
    const ratio = k / HB_HALF;
    const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - ratio * ratio))) / denom;
    taps[j] = sinc * win;
  }
  return taps;
})();

/**
 * 2x-oversampled asymmetric tanh waveshaper with 39-tap Kaiser half-band
 * linear-phase interpolation and decimation (10 symmetric tap pairs each).
 */
export class OversampledSaturator {
  private readonly upBuf = new Float32Array(HB_PAIRS * 2);
  private upIdx = 0;

  // Decimation split into even and odd sub-streams for branchless zero-skipping
  private readonly decEven = new Float32Array(HB_PAIRS * 2);
  private readonly decOdd = new Float32Array(HB_PAIRS * 2);
  private decIdx = 0;

  private dcOffset: number;

  constructor(
    private drive = 2.0,
    private asymmetry = 0.1,
  ) {
    this.dcOffset = Math.tanh(this.drive * this.asymmetry);
  }

  setParams(drive: number, asymmetry = this.asymmetry): void {
    this.drive = Math.max(0.01, drive);
    this.asymmetry = clamp(asymmetry, -0.8, 0.8);
    this.dcOffset = Math.tanh(this.drive * this.asymmetry);
  }

  reset(): void {
    this.upBuf.fill(0);
    this.decEven.fill(0);
    this.decOdd.fill(0);
    this.upIdx = 0;
    this.decIdx = 0;
  }

  private shape(u: number): number {
    return Math.tanh(this.drive * (u + this.asymmetry)) - this.dcOffset;
  }

  process(input: number): number {
    const ringLen = HB_PAIRS * 2; // 20
    this.upBuf[this.upIdx] = input;

    // Center of the 20-sample upsample buffer is offset by HB_PAIRS (10) samples back -> exact integer delay
    const center = (this.upIdx - HB_PAIRS + 1 + ringLen) % ringLen;
    const uEven = this.upBuf[center]!;

    // Odd 2x sample sits halfway between upBuf[center] and upBuf[center + 1]
    let uOdd = 0;
    for (let j = 0; j < HB_PAIRS; j++) {
      const idxPos = (center + 1 + j) % ringLen;
      const idxNeg = (center - j + ringLen) % ringLen;
      uOdd += HB_ODD_TAPS[j]! * (this.upBuf[idxPos]! + this.upBuf[idxNeg]!);
    }
    uOdd *= 2;

    this.upIdx = (this.upIdx + 1) % ringLen;

    // Apply nonlinearity at 2x rate
    const sEven = this.shape(uEven);
    const sOdd = this.shape(uOdd);

    // Push into split decimation rings
    this.decEven[this.decIdx] = sEven;
    this.decOdd[this.decIdx] = sOdd;

    const dCenter = (this.decIdx - HB_PAIRS + 1 + ringLen) % ringLen;
    let out = 0.5 * this.decEven[dCenter]!;
    for (let j = 0; j < HB_PAIRS; j++) {
      // Odd samples around dCenter (which is at even position 2*dCenter) are at 2*dCenter ± (2j+1):
      // +1 -> decOdd[dCenter], -1 -> decOdd[dCenter - 1], +3 -> decOdd[dCenter + 1], -3 -> decOdd[dCenter - 2]...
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
  private readonly buf: Float32Array;
  private readonly mask: number;
  private writeIdx = 0;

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
    this.buf[this.writeIdx] = sample;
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
  private readonly atkCoeff: number;
  private readonly relCoeff: number;

  constructor(sampleRate: number, attackSeconds: number, releaseSeconds: number) {
    // tau = T / 3 so value reaches 95% in T seconds and ~99.3% in 1.67*T seconds
    this.atkCoeff = attackSeconds > 0 ? 1 - Math.exp(-3 / (attackSeconds * sampleRate)) : 1;
    this.relCoeff = releaseSeconds > 0 ? 1 - Math.exp(-3 / (releaseSeconds * sampleRate)) : 1;
  }

  get current(): number {
    return this.value;
  }

  reset(initial = 0): void {
    this.value = initial;
  }

  step(target: number): number {
    const c = target > this.value ? this.atkCoeff : this.relCoeff;
    this.value += (target - this.value) * c;
    return this.value;
  }
}
