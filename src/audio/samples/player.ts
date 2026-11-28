/** 32-voice worklet-safe Int16 sample player with fractional pitch, seamless crossfaded looping, and per-car eviction. */

import type { BusBuffers, BusId, CarId, LoadedSample } from '../types';
import { clamp } from '../dsp/primitives';

const INT16_SCALE = 1 / 32768;
export const MAX_SAMPLE_VOICES = 32;

const BUS_IDS: readonly BusId[] = [
  'engine',
  'chassis',
  'impact',
  'world',
  'ambience',
  'ui',
  'radio',
];

function busToIndex(bus: BusId): number {
  for (let i = 0; i < BUS_IDS.length; i++) {
    if (BUS_IDS[i] === bus) return i;
  }
  return 3; // world
}

export interface PlaySampleOptions {
  readonly bus: BusId;
  readonly gain?: number;
  readonly rate?: number;
  readonly pan?: number;
  readonly loop?: boolean;
}

function readInt16Linear(buf: Int16Array, pos: number): number {
  const len = buf.length;
  if (len === 0) return 0;
  if (pos <= 0) return buf[0]! * INT16_SCALE;
  const maxIdx = len - 1;
  if (pos >= maxIdx) return buf[maxIdx]! * INT16_SCALE;
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  const s0 = buf[i0]!;
  const s1 = buf[i0 + 1]!;
  return (s0 + (s1 - s0) * frac) * INT16_SCALE;
}

/**
 * Pure-TS 32-voice sample player running inside SoundGraph.
 * Uses Struct-of-Arrays TypedArrays for zero HeapNumber boxing and zero steady-state allocations.
 */
export class SamplePlayer {
  private readonly samples = new Map<string, LoadedSample>();
  private readonly voiceActive = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceLoop = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceBusIdx = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voicePos = new Float64Array(MAX_SAMPLE_VOICES);
  private readonly voiceRate = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceGain = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceTargetGain = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePan = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceAge = new Int32Array(MAX_SAMPLE_VOICES);
  private readonly voiceSample: Array<LoadedSample | null> = new Array(MAX_SAMPLE_VOICES).fill(null);

  private decodedBytes = 0;
  private playCounter = 0;
  private readonly gainSmoothCoeff: number;

  constructor(private readonly sampleRate: number) {
    this.gainSmoothCoeff = 1 - Math.exp(-1 / (0.005 * sampleRate));
  }

  private sampleByteLength(sample: LoadedSample): number {
    return sample.left.byteLength + (sample.right ? sample.right.byteLength : 0);
  }

  loadSample(sample: LoadedSample): void {
    const existing = this.samples.get(sample.id);
    if (existing) {
      this.stopVoicesForSample(sample.id);
      this.decodedBytes -= this.sampleByteLength(existing);
    }
    this.samples.set(sample.id, sample);
    this.decodedBytes += this.sampleByteLength(sample);
  }

  unloadSample(id: string): number {
    const existing = this.samples.get(id);
    if (!existing) return 0;
    this.stopVoicesForSample(id);
    const bytes = this.sampleByteLength(existing);
    this.samples.delete(id);
    this.decodedBytes = Math.max(0, this.decodedBytes - bytes);
    return bytes;
  }

  /** Evict all samples belonging to `car` (stops active voices and frees buffer references). */
  unloadCar(car: CarId): number {
    let freed = 0;
    for (const [id, sample] of this.samples) {
      if (sample.car === car) {
        this.stopVoicesForSample(id);
        freed += this.sampleByteLength(sample);
        this.samples.delete(id);
      }
    }
    this.decodedBytes = Math.max(0, this.decodedBytes - freed);
    return freed;
  }

  hasSample(id: string): boolean {
    return this.samples.has(id);
  }

  getSample(id: string): LoadedSample | undefined {
    return this.samples.get(id);
  }

  getSamplesForCar(car: CarId): LoadedSample[] {
    const out: LoadedSample[] = [];
    for (const sample of this.samples.values()) {
      if (sample.car === car) out.push(sample);
    }
    return out;
  }

  getDecodedBytes(): number {
    return this.decodedBytes;
  }

  activeVoiceCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceActive[i] === 1) count++;
    }
    return count;
  }

  private stopVoicesForSample(id: string): void {
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceActive[i] === 1 && this.voiceSample[i]?.id === id) {
        this.voiceActive[i] = 0;
        this.voiceSample[i] = null;
      }
    }
  }

  /** Start a sample voice. Returns voice index [0..31], or -1 if sample is not loaded. */
  play(id: string, opts: PlaySampleOptions): number {
    const sample = this.samples.get(id);
    if (!sample || sample.left.length === 0) return -1;

    let slot = -1;
    let oldestNonLoop = -1;
    let oldestNonLoopAge = 0x7fffffff;
    let oldestAny = 0;
    let oldestAnyAge = 0x7fffffff;

    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceActive[i] === 0) {
        slot = i;
        break;
      }
      const age = this.voiceAge[i]!;
      if (this.voiceLoop[i] === 0 && age < oldestNonLoopAge) {
        oldestNonLoopAge = age;
        oldestNonLoop = i;
      }
      if (age < oldestAnyAge) {
        oldestAnyAge = age;
        oldestAny = i;
      }
    }
    if (slot === -1) slot = oldestNonLoop !== -1 ? oldestNonLoop : oldestAny;

    const g = opts.gain ?? 1;
    this.voiceActive[slot] = 1;
    this.voiceSample[slot] = sample;
    this.voiceBusIdx[slot] = busToIndex(opts.bus);
    this.voicePos[slot] = 0;
    this.voiceRate[slot] = clamp(opts.rate ?? 1, 0.1, 8);
    this.voiceGain[slot] = g;
    this.voiceTargetGain[slot] = g;
    this.voicePan[slot] = clamp(opts.pan ?? 0, -1, 1);
    this.voiceLoop[slot] = opts.loop ? 1 : 0;
    this.voiceAge[slot] = ++this.playCounter;
    return slot;
  }

  setVoiceParams(voiceId: number, gain: number, rate: number, pan = 0): void {
    if (voiceId < 0 || voiceId >= MAX_SAMPLE_VOICES || this.voiceActive[voiceId] === 0) return;
    this.voiceTargetGain[voiceId] = Math.max(0, gain);
    this.voiceRate[voiceId] = clamp(rate, 0.1, 8);
    this.voicePan[voiceId] = clamp(pan, -1, 1);
  }

  stopVoice(voiceId: number): void {
    if (voiceId < 0 || voiceId >= MAX_SAMPLE_VOICES) return;
    this.voiceActive[voiceId] = 0;
    this.voiceSample[voiceId] = null;
  }

  stopAll(): void {
    this.voiceActive.fill(0);
    this.voiceSample.fill(null);
  }

  /** Render one specific voice into `outL`/`outR` (accumulates). Useful for tests & isolated renders. */
  renderVoiceTo(voiceId: number, outL: Float32Array, outR: Float32Array): void {
    if (voiceId < 0 || voiceId >= MAX_SAMPLE_VOICES || this.voiceActive[voiceId] === 0) return;
    const sample = this.voiceSample[voiceId];
    if (!sample) return;
    this.mixVoice(voiceId, sample, outL, outR, outL.length);
  }

  /** Render all active voices into their assigned stereo bus buffers. */
  renderAll(buses: BusBuffers, count: number): void {
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceActive[i] === 0) continue;
      const sample = this.voiceSample[i];
      if (!sample) continue;
      const busId = BUS_IDS[this.voiceBusIdx[i]!]!;
      const bus = buses[busId];
      this.mixVoice(i, sample, bus.left, bus.right, count);
    }
  }

  private mixVoice(
    slot: number,
    sample: LoadedSample,
    outL: Float32Array,
    outR: Float32Array,
    count: number,
  ): void {
    const leftBuf = sample.left;
    const rightBuf = sample.right;
    const len = leftBuf.length;
    const srRatio = sample.sampleRate / this.sampleRate;
    const step = this.voiceRate[slot]! * srRatio;
    const isLoop = this.voiceLoop[slot] === 1;

    const loopStart = clamp(sample.loopStart, 0, Math.max(0, len - 2));
    const loopEnd = clamp(sample.loopEnd > loopStart ? sample.loopEnd : len - 1, loopStart + 1, len - 1);
    const loopLen = loopEnd - loopStart;
    const requestedXfade = sample.crossfadeSamples ?? Math.round(0.04 * sample.sampleRate);
    const hasLeadIn = loopStart >= requestedXfade && requestedXfade > 0;
    const xfade = Math.min(requestedXfade, Math.floor(loopLen * 0.45));

    const angle = (this.voicePan[slot]! + 1) * (Math.PI * 0.25);
    const panL = Math.cos(angle);
    const panR = Math.sin(angle);
    const gSmooth = this.gainSmoothCoeff;

    let pos = this.voicePos[slot]!;
    let gain = this.voiceGain[slot]!;
    const targetGain = this.voiceTargetGain[slot]!;

    for (let i = 0; i < count; i++) {
      gain += (targetGain - gain) * gSmooth;

      let sL = 0;
      let sR = 0;

      if (isLoop && loopLen > 2) {
        if (pos >= loopEnd) {
          pos = hasLeadIn
            ? loopStart + ((pos - loopEnd) % loopLen)
            : loopStart + xfade + ((pos - loopEnd) % Math.max(1, loopLen - xfade));
        }

        const xfadeStart = loopEnd - xfade;
        if (xfade > 1 && pos >= xfadeStart) {
          // Smooth raised-cosine (Hann) crossfade eliminates C0 & C1 discontinuities at loop wrap
          const t = (pos - xfadeStart) / xfade;
          const fadeIn = 0.5 - 0.5 * Math.cos(Math.PI * t);
          const fadeOut = 1 - fadeIn;
          const wrapPos = hasLeadIn
            ? loopStart - xfade + (pos - xfadeStart)
            : loopStart + (pos - xfadeStart);

          const aL = readInt16Linear(leftBuf, pos);
          const bL = readInt16Linear(leftBuf, wrapPos);
          sL = aL * fadeOut + bL * fadeIn;

          if (rightBuf) {
            const aR = readInt16Linear(rightBuf, pos);
            const bR = readInt16Linear(rightBuf, wrapPos);
            sR = aR * fadeOut + bR * fadeIn;
          } else {
            sR = sL;
          }
        } else {
          sL = readInt16Linear(leftBuf, pos);
          sR = rightBuf ? readInt16Linear(rightBuf, pos) : sL;
        }
        pos += step;
        if (pos >= loopEnd) {
          pos = hasLeadIn
            ? loopStart + (pos - loopEnd)
            : loopStart + xfade + (pos - loopEnd);
        }
      } else {
        if (pos >= len - 1) {
          this.voiceActive[slot] = 0;
          this.voiceSample[slot] = null;
          break;
        }
        sL = readInt16Linear(leftBuf, pos);
        sR = rightBuf ? readInt16Linear(rightBuf, pos) : sL;
        pos += step;
      }

      if (rightBuf) {
        outL[i] = outL[i]! + sL * gain * panL * Math.SQRT2;
        outR[i] = outR[i]! + sR * gain * panR * Math.SQRT2;
      } else {
        outL[i] = outL[i]! + sL * gain * panL;
        outR[i] = outR[i]! + sR * gain * panR;
      }
    }

    this.voicePos[slot] = pos;
    this.voiceGain[slot] = gain;
  }
}
