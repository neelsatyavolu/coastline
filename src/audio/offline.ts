/** Headless 48 kHz OfflineRenderer, WAV 16-bit encoder/decoder, and ITU-R BS.1770-4 / Schroeder / Goertzel metrics. */

import { SoundGraph } from './mixer/graph';
import { defaultAudioFrame, type AudioFrame, type LoadedSample } from './types';

const QUANTUM = 128;

export interface RenderedAudio {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
}

export interface DecodedWavInt16 {
  readonly sampleRate: number;
  readonly channels: 1 | 2;
  readonly left: Int16Array;
  readonly right?: Int16Array;
}

/** Headless renderer driving the exact same SoundGraph used by the browser AudioWorklet. */
export class OfflineRenderer {
  readonly graph: SoundGraph;

  constructor(readonly sampleRate = 48_000) {
    this.graph = new SoundGraph(sampleRate, QUANTUM);
  }

  render(
    seconds: number,
    frameAt?: (timeSeconds: number, blockIndex: number) => AudioFrame | void,
    radioInL?: Float32Array,
    radioInR?: Float32Array,
  ): RenderedAudio {
    const blocks = Math.max(1, Math.ceil((seconds * this.sampleRate) / QUANTUM));
    const total = blocks * QUANTUM;
    const left = new Float32Array(total);
    const right = new Float32Array(total);

    for (let b = 0; b < blocks; b++) {
      const at = b * QUANTUM;
      const t = at / this.sampleRate;
      const frame = frameAt ? frameAt(t, b) : b === 0 ? defaultAudioFrame() : undefined;
      if (frame) this.graph.setFrame(frame);

      const rL = radioInL ? radioInL.subarray(at, Math.min(at + QUANTUM, radioInL.length)) : undefined;
      const rR = radioInR ? radioInR.subarray(at, Math.min(at + QUANTUM, radioInR.length)) : undefined;
      this.graph.render(left.subarray(at, at + QUANTUM), right.subarray(at, at + QUANTUM), rL, rR);
    }

    return { left, right, sampleRate: this.sampleRate };
  }
}

/** Encode stereo Float32 audio into a standard 16-bit PCM RIFF/WAVE Uint8Array. */
export function encodeWav16(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 48_000,
): Uint8Array {
  const frames = Math.min(left.length, right.length);
  const dataBytes = frames * 4;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);

  const writeStr = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let pos = 44;
  for (let i = 0; i < frames; i++) {
    const sL = Math.max(-1, Math.min(1, left[i]!));
    const sR = Math.max(-1, Math.min(1, right[i]!));
    view.setInt16(pos, Math.round(sL * 32767), true);
    view.setInt16(pos + 2, Math.round(sR * 32767), true);
    pos += 4;
  }
  return bytes;
}

/** Decode a RIFF/WAVE (16-bit PCM or 32-bit IEEE float, mono or stereo) buffer into Int16Arrays. */
export function decodeWavToInt16(bytes: Uint8Array): DecodedWavInt16 {
  if (bytes.byteLength < 44) throw new Error('WAV buffer too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number): string =>
    String.fromCharCode(bytes[off]!, bytes[off + 1]!, bytes[off + 2]!, bytes[off + 3]!);

  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Invalid RIFF/WAVE header');

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 48_000;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (chunkId === 'fmt ' && body + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(body, true);
      numChannels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = body;
      dataSize = Math.min(chunkSize, bytes.byteLength - body);
      break;
    }
    offset = body + chunkSize + (chunkSize & 1);
  }

  if (dataOffset < 0 || numChannels < 1) throw new Error('WAV missing fmt or data chunk');
  const isPcm16 = audioFormat === 1 && bitsPerSample === 16;
  const isFloat32 = audioFormat === 3 && bitsPerSample === 32;
  if (!isPcm16 && !isFloat32) {
    throw new Error(`Unsupported WAV format=${audioFormat} bits=${bitsPerSample}`);
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * numChannels;
  const frames = Math.floor(dataSize / frameBytes);
  const outChannels: 1 | 2 = numChannels >= 2 ? 2 : 1;
  const left = new Int16Array(frames);
  const right = outChannels === 2 ? new Int16Array(frames) : undefined;

  for (let i = 0; i < frames; i++) {
    const base = dataOffset + i * frameBytes;
    if (isPcm16) {
      left[i] = view.getInt16(base, true);
      if (right) right[i] = view.getInt16(base + 2, true);
    } else {
      const fL = Math.max(-1, Math.min(1, view.getFloat32(base, true)));
      left[i] = Math.round(fL * 32767);
      if (right) {
        const fR = Math.max(-1, Math.min(1, view.getFloat32(base + 4, true)));
        right[i] = Math.round(fR * 32767);
      }
    }
  }

  return right ? { sampleRate, channels: 2, left, right } : { sampleRate, channels: 1, left };
}

/** Convenience helper converting WAV bytes into a LoadedSample ready for SoundGraph.samples. */
export function wavToLoadedSample(
  id: string,
  wavBytes: Uint8Array,
  meta: Partial<Omit<LoadedSample, 'id' | 'sampleRate' | 'channels' | 'left' | 'right'>> = {},
): LoadedSample {
  const decoded = decodeWavToInt16(wavBytes);
  return {
    id,
    sampleRate: decoded.sampleRate,
    channels: decoded.channels,
    left: decoded.left,
    right: decoded.right,
    loopStart: meta.loopStart ?? 0,
    loopEnd: meta.loopEnd ?? Math.max(1, decoded.left.length - 1),
    crossfadeSamples: meta.crossfadeSamples,
    car: meta.car,
    rpm: meta.rpm,
    load: meta.load,
  };
}

export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

export function peak(samples: Float32Array): number {
  let m = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > m) m = a;
  }
  return m;
}

/** 2x oversampled true-peak estimate using 4-point Catmull-Rom midpoint interpolation. */
export function truePeak2x(samples: Float32Array): number {
  let m = peak(samples);
  for (let i = 1; i < samples.length - 2; i++) {
    const mid = Math.abs(
      (-samples[i - 1]! + 9 * samples[i]! + 9 * samples[i + 1]! - samples[i + 2]!) * 0.0625,
    );
    if (mid > m) m = mid;
  }
  return m;
}

/**
 * Independent 8x Hann-windowed sinc true-peak estimator (65-tap kernel, ±32 taps).
 * Used by tests and preview validation independently of the limiter's internal detector.
 */
export function truePeak8x(samples: Float32Array): number {
  const n = samples.length;
  if (n === 0) return 0;
  let tp = peak(samples);
  const half = 32;
  if (n <= half * 2 + 2) return tp;

  // Precompute 7 fractional-phase kernels (u = 1..7)
  const kernels: Float64Array[] = [];
  const kLen = half * 2 + 1;
  for (let u = 1; u < 8; u++) {
    const frac = u / 8;
    const ker = new Float64Array(kLen);
    for (let k = -half; k <= half; k++) {
      const d = frac - k;
      const sinc = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
      const win = 0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1));
      ker[k + half] = sinc * win;
    }
    kernels.push(ker);
  }

  for (let i = half; i < n - half - 1; i++) {
    for (let p = 0; p < 7; p++) {
      const ker = kernels[p]!;
      let sum = 0;
      const base = i - half;
      for (let k = 0; k < kLen; k++) {
        sum += samples[base + k]! * ker[k]!;
      }
      const a = Math.abs(sum);
      if (a > tp) tp = a;
    }
  }
  return tp;
}

export function dbfs(linear: number): number {
  return 20 * Math.log10(Math.max(linear, 1e-12));
}

/** Single-frequency Goertzel DFT magnitude (normalised to sine peak amplitude). */
export function goertzel(samples: Float32Array, freqHz: number, sampleRate = 48_000): number {
  const n = samples.length;
  if (n === 0) return 0;
  const w = (2 * Math.PI * freqHz) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const s0 = samples[i]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
  return (2 * Math.sqrt(power)) / n;
}

/**
 * Measure RT60 (seconds) via Schroeder backwards energy integration + ISO 3382 T30
 * linear regression from -5 dB to -35 dB (falling back to -25 dB for very short tails).
 */
export function measureRt60(ir: Float32Array, sampleRate = 48_000): number {
  const n = ir.length;
  if (n < 16) return 0;

  const schroeder = new Float64Array(n);
  let acc = 0;
  for (let i = n - 1; i >= 0; i--) {
    const v = ir[i]!;
    acc += v * v;
    schroeder[i] = acc;
  }
  const totalEnergy = schroeder[0]!;
  if (totalEnergy <= 1e-24) return 0;

  let idxStart = -1;
  let idxEnd35 = -1;
  let idxEnd25 = -1;
  for (let i = 0; i < n; i++) {
    const db = 10 * Math.log10(Math.max(schroeder[i]!, 1e-30) / totalEnergy);
    if (idxStart === -1 && db <= -5) idxStart = i;
    if (idxEnd25 === -1 && db <= -25) idxEnd25 = i;
    if (idxEnd35 === -1 && db <= -35) {
      idxEnd35 = i;
      break;
    }
  }
  if (idxStart === -1) return 0;
  const idxEnd = idxEnd35 !== -1 ? idxEnd35 : idxEnd25;
  if (idxEnd <= idxStart + 4) return 0;

  let sumT = 0;
  let sumY = 0;
  let sumTT = 0;
  let sumTY = 0;
  const count = idxEnd - idxStart + 1;
  for (let i = idxStart; i <= idxEnd; i++) {
    const t = i / sampleRate;
    const y = 10 * Math.log10(Math.max(schroeder[i]!, 1e-30) / totalEnergy);
    sumT += t;
    sumY += y;
    sumTT += t * t;
    sumTY += t * y;
  }
  const denom = count * sumTT - sumT * sumT;
  if (Math.abs(denom) < 1e-18) return 0;
  const slope = (count * sumTY - sumT * sumY) / denom;
  if (slope >= -1e-6) return 0;
  return -60 / slope;
}

/**
 * Measure loop-seam discontinuity (dBFS) relative to the signal's local interior predictability:
 * 1. Trains an order-12 Levinson-Durbin LPC using biased autocorrelation (guaranteed PSD) with
 *    reflection coefficients clamped to [-0.999, 0.999] for strict numerical stability on pure
 *    quantized Int16 sines and dense harmonic combs, and compares seam residual RMS against the
 *    local interior collar around the seam (catching defects in quiet sections of varying loops).
 * 2. Checks multi-scale local mean steps (16, 64, 128 samples) flush against the seam using a
 *    robust MAD/percentile threshold, catching DC ramps/steps even on white noise.
 */
export function measureLoopSeamDbfs(
  samples: Int16Array | Float32Array,
  loopStart: number,
  loopEnd: number,
): number {
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const n = samples.length;
  const s = Math.max(0, Math.min(n - 1, Math.floor(loopStart)));
  const e = Math.max(1, Math.min(n, Math.floor(loopEnd)));
  const len = e - s;
  if (len < 32) {
    const a = samples[Math.max(0, e - 1)]! * scale;
    const b = samples[s]! * scale;
    return dbfs(Math.abs(b - a));
  }

  const x = new Float64Array(len);
  for (let i = 0; i < len; i++) x[i] = samples[s + i]! * scale;

  // 1. Order-12 biased autocorrelation LPC (Toeplitz PSD -> strictly stable Levinson-Durbin)
  const P = Math.min(12, Math.floor(len / 8));
  const R = new Float64Array(P + 1);
  for (let lag = 0; lag <= P; lag++) {
    let sum = 0;
    for (let i = lag; i < len; i++) sum += x[i]! * x[i - lag]!;
    R[lag] = sum / len;
  }
  if (R[0]! <= 1e-24) return dbfs(0);
  R[0] = R[0]! * (1 + 1e-5) + 1e-12;

  const a = new Float64Array(P + 1);
  const aPrev = new Float64Array(P + 1);
  a[0] = 1;
  let err = R[0]!;
  for (let m = 1; m <= P; m++) {
    let acc = R[m]!;
    for (let k = 1; k < m; k++) acc += a[k]! * R[m - k]!;
    let kRefl = err > 1e-18 ? -acc / err : 0;
    if (kRefl > 0.999) kRefl = 0.999;
    else if (kRefl < -0.999) kRefl = -0.999;
    aPrev.set(a);
    a[m] = kRefl;
    for (let k = 1; k < m; k++) a[k] = aPrev[k]! + kRefl * aPrev[m - k]!;
    err *= Math.max(1e-6, 1 - kRefl * kRefl);
  }

  // Local interior 4-sample residual RMS windows in a collar around the seam (up to 640 samples/side)
  // Using local collar max matches genuine periodic transients (e.g. 100 Hz 60-harmonic sawtooth)
  // while remaining tiny in quiet edges of amplitude-varying loops.
  const W = 4;
  const collar = Math.min(640, Math.floor((len - P) / 2));
  let refLpc = 0;
  const evalInteriorWin = (base: number): number => {
    let sq = 0;
    for (let j = 0; j < W; j++) {
      const idx = base + j;
      let r = x[idx]!;
      for (let k = 1; k <= P; k++) r += a[k]! * x[idx - k]!;
      sq += r * r;
    }
    return Math.sqrt(sq / W);
  };

  for (let base = P; base + W <= P + collar; base += W) {
    const v = evalInteriorWin(base);
    if (v > refLpc) refLpc = v;
  }
  const tailStart = Math.max(P + collar, len - collar);
  for (let base = tailStart; base + W <= len; base += W) {
    const v = evalInteriorWin(base);
    if (v > refLpc) refLpc = v;
  }

  // Seam residual RMS across the wrap boundary m = 0..P-1
  let seamLpc = 0;
  for (let start = 0; start <= P - W; start++) {
    let sq = 0;
    for (let j = 0; j < W; j++) {
      const m = start + j;
      let r = x[m]!;
      for (let k = 1; k <= P; k++) r += a[k]! * x[(m - k + len) % len]!;
      sq += r * r;
    }
    const val = Math.sqrt(sq / W);
    if (val > seamLpc) seamLpc = val;
  }
  const excessLpc = Math.max(0, seamLpc - refLpc * 1.2 - 1e-4);

  // 2. Multi-scale local mean step check flush against the seam (catches DC steps/ramps on white noise)
  let excessDc = 0;
  const scales = [16, 64, 128];
  for (let si = 0; si < scales.length; si++) {
    const mw = scales[si]!;
    const mBlocks = Math.floor(len / mw);
    if (mBlocks < 6) continue;
    let sumHead = 0;
    let sumTail = 0;
    for (let j = 0; j < mw; j++) {
      sumHead += x[j]!;
      sumTail += x[len - mw + j]!;
    }
    const seamDc = Math.abs(sumHead / mw - sumTail / mw);

    // Adjacent block-mean diffs in a local collar (>= 640 samples/side so periodic waveforms repeat inside)
    const sideBlocks = Math.min(Math.max(16, Math.ceil(640 / mw)), Math.floor(mBlocks / 2));
    const diffs: number[] = [];
    const blockMean = (offset: number): number => {
      let sum = 0;
      for (let j = 0; j < mw; j++) sum += x[offset + j]!;
      return sum / mw;
    };
    let prev = blockMean(0);
    for (let b = 1; b < sideBlocks; b++) {
      const cur = blockMean(b * mw);
      diffs.push(Math.abs(cur - prev));
      prev = cur;
    }
    const tailBlocksStart = Math.max(sideBlocks * mw, len - sideBlocks * mw);
    let prevT = blockMean(tailBlocksStart);
    for (let off = tailBlocksStart + mw; off + mw <= len; off += mw) {
      const cur = blockMean(off);
      diffs.push(Math.abs(cur - prevT));
      prevT = cur;
    }
    if (diffs.length < 4) continue;
    diffs.sort((u, v) => u - v);
    const medianDiff = diffs[Math.floor(diffs.length * 0.5)]!;
    const maxDiff = diffs[diffs.length - 1]!;
    const madThresh = (medianDiff / 0.6745) * 4.3;
    const refDc = Math.max(maxDiff * 1.15, madThresh);
    const ex = Math.max(0, seamDc - refDc);
    if (ex > excessDc) excessDc = ex;
  }

  return dbfs(Math.max(excessLpc, excessDc));
}

/** Apply ITU-R BS.1770-4 K-weighting (48 kHz exact coefficients, bilinear fallback otherwise). */
function kWeight(input: Float32Array, sampleRate: number): Float32Array {
  const n = input.length;
  const out = new Float32Array(n);

  let b0 = 1.53512485958697;
  let b1 = -2.69169618940638;
  let b2 = 1.19839281085285;
  let a1 = -1.69065929318241;
  let a2 = 0.73248077421585;

  if (sampleRate !== 48_000) {
    const db = 3.999843853973347;
    const f0 = 1681.974450955533;
    const q = 0.7071752369554196;
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const vh = Math.pow(10, db / 20);
    const vb = Math.pow(vh, 0.4996667741545416);
    const a0 = 1 + k / q + k * k;
    b0 = (vh + (vb * k) / q + k * k) / a0;
    b1 = (2 * (k * k - vh)) / a0;
    b2 = (vh - (vb * k) / q + k * k) / a0;
    a1 = (2 * (k * k - 1)) / a0;
    a2 = (1 - k / q + k * k) / a0;
  }

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < n; i++) {
    const x = input[i]!;
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }

  let hb0 = 1.0;
  let hb1 = -2.0;
  let hb2 = 1.0;
  let ha1 = -1.99004745483398;
  let ha2 = 0.99007225036621;

  if (sampleRate !== 48_000) {
    const f0 = 38.13547087602444;
    const q = 0.5003270373238773;
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const a0 = 1 + k / q + k * k;
    hb0 = 1 / a0;
    hb1 = -2 / a0;
    hb2 = 1 / a0;
    ha1 = (2 * (k * k - 1)) / a0;
    ha2 = (1 - k / q + k * k) / a0;
  }

  z1 = 0;
  z2 = 0;
  for (let i = 0; i < n; i++) {
    const x = out[i]!;
    const y = hb0 * x + z1;
    z1 = hb1 * x - ha1 * y + z2;
    z2 = hb2 * x - ha2 * y;
    out[i] = y;
  }

  return out;
}

/** ITU-R BS.1770-4 gated integrated stereo loudness in LUFS. */
export function integratedLufs(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 48_000,
): number {
  const n = Math.min(left.length, right.length);
  if (n === 0) return -Infinity;

  const kL = kWeight(left.subarray(0, n), sampleRate);
  const kR = kWeight(right.subarray(0, n), sampleRate);

  const winLen = Math.max(1, Math.round(0.4 * sampleRate));
  const hop = Math.max(1, Math.round(0.1 * sampleRate));
  const blockPowers: number[] = [];

  if (n < winLen) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += kL[i]! * kL[i]! + kR[i]! * kR[i]!;
    const p = sum / n;
    return p > 1e-24 ? -0.691 + 10 * Math.log10(p) : -Infinity;
  }

  for (let start = 0; start + winLen <= n; start += hop) {
    let sum = 0;
    for (let i = start; i < start + winLen; i++) {
      sum += kL[i]! * kL[i]! + kR[i]! * kR[i]!;
    }
    const z = sum / winLen;
    if (z > 1e-24 && -0.691 + 10 * Math.log10(z) > -70) {
      blockPowers.push(z);
    }
  }
  if (blockPowers.length === 0) return -Infinity;

  let meanAbs = 0;
  for (let i = 0; i < blockPowers.length; i++) meanAbs += blockPowers[i]!;
  meanAbs /= blockPowers.length;
  const relGateLufs = -0.691 + 10 * Math.log10(meanAbs) - 10;

  let gatedSum = 0;
  let gatedCount = 0;
  for (let i = 0; i < blockPowers.length; i++) {
    const z = blockPowers[i]!;
    if (-0.691 + 10 * Math.log10(z) >= relGateLufs) {
      gatedSum += z;
      gatedCount++;
    }
  }
  if (gatedCount === 0) return -Infinity;
  return -0.691 + 10 * Math.log10(gatedSum / gatedCount);
}

/** Compute power-weighted spectral centroid (Hz) via logarithmic Goertzel probe grid. */
export function spectralCentroid(
  samples: Float32Array,
  sampleRate = 48_000,
  minHz = 40,
  maxHz = 12_000,
  bins = 64,
): number {
  let num = 0;
  let den = 0;
  const hi = Math.min(maxHz, sampleRate * 0.45);
  const ratio = Math.pow(hi / minHz, 1 / Math.max(1, bins - 1));
  let f = minHz;
  for (let i = 0; i < bins; i++) {
    const mag = goertzel(samples, f, sampleRate);
    const p = mag * mag;
    num += f * p;
    den += p;
    f *= ratio;
  }
  return den > 1e-24 ? num / den : 0;
}
