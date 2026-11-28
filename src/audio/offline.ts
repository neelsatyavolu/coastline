/** Headless 48 kHz OfflineRenderer, WAV encoder, and ITU-R BS.1770-4 / Schroeder / Goertzel audio metrics. */

import { SoundGraph } from './mixer/graph';
import { defaultAudioFrame, type AudioFrame } from './types';

const QUANTUM = 128;

export interface RenderedAudio {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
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
  const dataBytes = frames * 4; // 2 channels * 2 bytes
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);

  const writeStr = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); // byte rate
  view.setUint16(32, 4, true); // block align
  view.setUint16(34, 16, true); // bits per sample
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

  // Least-squares fit of dB(t) = a + b * t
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
  const slope = (count * sumTY - sumT * sumY) / denom; // dB/s (negative)
  if (slope >= -1e-6) return 0;
  return -60 / slope;
}

/** Measure raw loop seam jump amplitude (dBFS) between loopEnd - 1 and loopStart. */
export function measureLoopSeamDbfs(
  samples: Int16Array | Float32Array,
  loopStart: number,
  loopEnd: number,
): number {
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const iStart = Math.max(0, Math.min(samples.length - 1, loopStart));
  const iEnd = Math.max(1, Math.min(samples.length - 1, loopEnd));
  const a = samples[iEnd - 1]! * scale;
  const b = samples[iStart]! * scale;
  return dbfs(Math.abs(b - a));
}

/** Apply ITU-R BS.1770-4 K-weighting (48 kHz exact coefficients, scaled bilinearly if needed). */
function kWeight(input: Float32Array, sampleRate: number): Float32Array {
  const n = input.length;
  const out = new Float32Array(n);

  // Stage 1: pre-filter high-shelf (+4 dB @ 1681.97 Hz)
  // Exact ITU-R BS.1770-4 coefficients for 48 kHz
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

  // Stage 2: RLB high-pass (38.135 Hz)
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

/** Compute power-weighted spectral centroid (Hz) via logarithmic/linear Goertzel probe grid. */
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
