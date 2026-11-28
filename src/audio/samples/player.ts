/** 32-voice worklet-safe Int16 sample player: generation handles, protected loops, click-free fades, spatialisation, per-car eviction. */

import { clamp, finiteOr, flushDenormal } from '../dsp/primitives';
import { computeSpatialParamsInto, createMutableSpatialParams } from '../dsp/spatial';
import type { BusBuffers, BusId, CarId, ListenerState, LoadedSample, Vec3 } from '../types';

const INT16_SCALE = 1 / 32768;
export const MAX_SAMPLE_VOICES = 32;

const STATE_FREE = 0;
const STATE_ACTIVE = 1;
const STATE_RELEASING = 2;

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

export interface SampleSpatialOptions {
  readonly pos: Vec3;
  readonly vel?: Vec3;
  readonly dRef?: number;
}

export interface PlaySampleOptions {
  readonly bus: BusId;
  readonly gain?: number;
  readonly rate?: number;
  readonly pan?: number;
  readonly loop?: boolean;
  readonly priority?: number;
  readonly spatial?: SampleSpatialOptions;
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
 * Struct-of-Arrays layout guarantees zero steady-state allocations and generation-tagged
 * handles prevent stale voice stops or hijacked voice params.
 */
export class SamplePlayer {
  private readonly samples = new Map<string, LoadedSample>();

  // Voice pool SoA arrays
  private readonly voiceState = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceGen = new Int32Array(MAX_SAMPLE_VOICES);
  private readonly voicePriority = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceLoop = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceBusIdx = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voicePos = new Float64Array(MAX_SAMPLE_VOICES);
  private readonly voiceRate = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceTargetRate = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceGain = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceTargetGain = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceEnv = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceTargetEnv = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePan = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceTargetPan = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceCachedPan = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePanL = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePanR = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceLastL = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceLastR = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceAge = new Int32Array(MAX_SAMPLE_VOICES);
  private readonly voiceSample: Array<LoadedSample | null> = new Array(MAX_SAMPLE_VOICES).fill(null);

  // Per-voice optional 3D spatial metadata (zero allocation)
  private readonly voiceSpatial = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voicePosX = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePosY = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePosZ = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceVelX = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceVelY = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceVelZ = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceDRef = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceSpatialGain = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceSpatialDoppler = new Float32Array(MAX_SAMPLE_VOICES);

  // Per-bus de-click decay tails for abrupt sample eviction / voice stealing
  private readonly declickL = new Float64Array(BUS_IDS.length);
  private readonly declickR = new Float64Array(BUS_IDS.length);

  private readonly spatialScratch = createMutableSpatialParams();
  private readonly tmpPos: [number, number, number] = [0, 0, 0];
  private readonly tmpVel: [number, number, number] = [0, 0, 0];

  private decodedBytes = 0;
  private playCounter = 0;
  private nextGen = 1;

  private readonly paramSmoothCoeff: number;
  private readonly attackCoeff: number;
  private readonly releaseCoeff: number;
  private readonly declickDecay: number;

  constructor(private readonly sampleRate: number) {
    this.paramSmoothCoeff = 1 - Math.exp(-1 / (0.005 * sampleRate)); // 5 ms gain/pan/rate slew
    this.attackCoeff = 1 - Math.exp(-3 / (0.003 * sampleRate)); // 3 ms click-free onset
    this.releaseCoeff = 1 - Math.exp(-3 / (0.005 * sampleRate)); // 5 ms click-free release
    this.declickDecay = Math.exp(-1 / (0.002 * sampleRate)); // 2 ms eviction de-click
  }

  private sampleByteLength(sample: LoadedSample): number {
    return sample.left.byteLength + (sample.right ? sample.right.byteLength : 0);
  }

  private resolveSlot(handle: number, allowReleasing = false): number {
    if (!Number.isInteger(handle) || handle < 64) return -1;
    const slot = handle & 63;
    const gen = handle >>> 6;
    if (slot >= MAX_SAMPLE_VOICES) return -1;
    const st = this.voiceState[slot]!;
    if (st === STATE_FREE) return -1;
    if (!allowReleasing && st !== STATE_ACTIVE) return -1;
    return this.voiceGen[slot] === gen ? slot : -1;
  }

  private hardCutSlot(slot: number): void {
    if (this.voiceState[slot] !== STATE_FREE) {
      const busIdx = this.voiceBusIdx[slot]!;
      this.declickL[busIdx] = this.declickL[busIdx]! + this.voiceLastL[slot]!;
      this.declickR[busIdx] = this.declickR[busIdx]! + this.voiceLastR[slot]!;
    }
    this.voiceState[slot] = STATE_FREE;
    this.voiceSample[slot] = null;
    this.voiceSpatial[slot] = 0;
    this.voiceLastL[slot] = 0;
    this.voiceLastR[slot] = 0;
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

  /** Evict all samples belonging to `car` (de-clicks active voices and frees buffer references immediately). */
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

  isPlaying(handle: number): boolean {
    return this.resolveSlot(handle, false) !== -1;
  }

  activeVoiceCount(): number {
    let count = 0;
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceState[i] === STATE_ACTIVE) count++;
    }
    return count;
  }

  private stopVoicesForSample(id: string): void {
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceState[i] !== STATE_FREE && this.voiceSample[i]?.id === id) {
        this.hardCutSlot(i);
      }
    }
  }

  /** Start a sample voice. Returns generation-tagged handle (>= 64), or -1 if unavailable/rejected by priority. */
  play(id: string, opts: PlaySampleOptions): number {
    const sample = this.samples.get(id);
    if (!sample || sample.left.length === 0) return -1;

    const isLoop = opts.loop ?? false;
    const priority = clamp(Math.round(finiteOr(opts.priority ?? (isLoop ? 2 : 1), 1)), 0, 255);

    let slot = -1;
    let oldestReleasing = -1;
    let oldestReleasingAge = 0x7fffffff;
    let stealCandidate = -1;
    let stealPriority = 256;
    let stealAge = 0x7fffffff;

    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      const st = this.voiceState[i]!;
      if (st === STATE_FREE) {
        slot = i;
        break;
      }
      const age = this.voiceAge[i]!;
      if (st === STATE_RELEASING) {
        if (age < oldestReleasingAge) {
          oldestReleasingAge = age;
          oldestReleasing = i;
        }
        continue;
      }
      const p = this.voicePriority[i]!;
      // Only steal voices with priority <= incoming priority (protects loops from one-shot stealing)
      if (p <= priority && (p < stealPriority || (p === stealPriority && age < stealAge))) {
        stealPriority = p;
        stealAge = age;
        stealCandidate = i;
      }
    }

    if (slot === -1) {
      if (oldestReleasing !== -1) {
        slot = oldestReleasing;
        this.hardCutSlot(slot);
      } else if (stealCandidate !== -1) {
        slot = stealCandidate;
        this.hardCutSlot(slot);
      } else {
        return -1;
      }
    }

    const gen = this.nextGen;
    this.nextGen = gen >= 0x01ff_ffff ? 1 : gen + 1;

    const gain = Math.max(0, finiteOr(opts.gain ?? 1, 1));
    const rate = clamp(finiteOr(opts.rate ?? 1, 1), 0.1, 8);
    const pan = clamp(finiteOr(opts.pan ?? 0, 0), -1, 1);
    const angle = (pan + 1) * (Math.PI * 0.25);

    this.voiceState[slot] = STATE_ACTIVE;
    this.voiceGen[slot] = gen;
    this.voicePriority[slot] = priority;
    this.voiceSample[slot] = sample;
    this.voiceBusIdx[slot] = busToIndex(opts.bus);
    this.voicePos[slot] = 0;
    this.voiceRate[slot] = rate;
    this.voiceTargetRate[slot] = rate;
    this.voiceGain[slot] = gain;
    this.voiceTargetGain[slot] = gain;
    this.voiceEnv[slot] = 0;
    this.voiceTargetEnv[slot] = 1;
    this.voicePan[slot] = pan;
    this.voiceTargetPan[slot] = pan;
    this.voiceCachedPan[slot] = pan;
    this.voicePanL[slot] = Math.cos(angle);
    this.voicePanR[slot] = Math.sin(angle);
    this.voiceLastL[slot] = 0;
    this.voiceLastR[slot] = 0;
    this.voiceLoop[slot] = isLoop ? 1 : 0;
    this.voiceAge[slot] = ++this.playCounter;

    if (opts.spatial) {
      this.voiceSpatial[slot] = 1;
      this.voicePosX[slot] = finiteOr(opts.spatial.pos[0], 0);
      this.voicePosY[slot] = finiteOr(opts.spatial.pos[1], 0);
      this.voicePosZ[slot] = finiteOr(opts.spatial.pos[2], 0);
      this.voiceVelX[slot] = finiteOr(opts.spatial.vel?.[0] ?? 0, 0);
      this.voiceVelY[slot] = finiteOr(opts.spatial.vel?.[1] ?? 0, 0);
      this.voiceVelZ[slot] = finiteOr(opts.spatial.vel?.[2] ?? 0, 0);
      this.voiceDRef[slot] = Math.max(0.5, finiteOr(opts.spatial.dRef ?? 10, 10));
      this.voiceSpatialGain[slot] = 1;
      this.voiceSpatialDoppler[slot] = 1;
    } else {
      this.voiceSpatial[slot] = 0;
      this.voiceSpatialGain[slot] = 1;
      this.voiceSpatialDoppler[slot] = 1;
    }

    return (gen << 6) | slot;
  }

  /** Update gain, playback rate, and optionally pan (omitting pan preserves existing target pan). */
  setVoiceParams(handle: number, gain: number, rate: number, pan?: number): void {
    const slot = this.resolveSlot(handle, false);
    if (slot === -1) return;
    this.voiceTargetGain[slot] = Math.max(0, finiteOr(gain, this.voiceTargetGain[slot]!));
    this.voiceTargetRate[slot] = clamp(finiteOr(rate, this.voiceTargetRate[slot]!), 0.1, 8);
    if (pan !== undefined) {
      this.voiceTargetPan[slot] = clamp(finiteOr(pan, this.voiceTargetPan[slot]!), -1, 1);
    }
  }

  /** Update 3D position/velocity for a spatialised voice (zero allocation). */
  setVoiceSpatial(handle: number, pos: Vec3, vel?: Vec3, dRef?: number): void {
    const slot = this.resolveSlot(handle, false);
    if (slot === -1) return;
    this.voiceSpatial[slot] = 1;
    this.voicePosX[slot] = finiteOr(pos[0], this.voicePosX[slot]!);
    this.voicePosY[slot] = finiteOr(pos[1], this.voicePosY[slot]!);
    this.voicePosZ[slot] = finiteOr(pos[2], this.voicePosZ[slot]!);
    if (vel) {
      this.voiceVelX[slot] = finiteOr(vel[0], 0);
      this.voiceVelY[slot] = finiteOr(vel[1], 0);
      this.voiceVelZ[slot] = finiteOr(vel[2], 0);
    }
    if (dRef !== undefined) {
      this.voiceDRef[slot] = Math.max(0.5, finiteOr(dRef, this.voiceDRef[slot]!));
    }
  }

  /** Recompute distance gain, pan, and Doppler for all spatialised voices (zero allocation). */
  updateSpatial(listener: ListenerState): void {
    const tmpPos = this.tmpPos;
    const tmpVel = this.tmpVel;
    const out = this.spatialScratch;
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceState[i] === STATE_FREE || this.voiceSpatial[i] === 0) continue;
      tmpPos[0] = this.voicePosX[i]!;
      tmpPos[1] = this.voicePosY[i]!;
      tmpPos[2] = this.voicePosZ[i]!;
      tmpVel[0] = this.voiceVelX[i]!;
      tmpVel[1] = this.voiceVelY[i]!;
      tmpVel[2] = this.voiceVelZ[i]!;
      computeSpatialParamsInto(listener, tmpPos, tmpVel, this.voiceDRef[i]!, out);
      this.voiceTargetPan[i] = out.pan;
      this.voiceSpatialGain[i] = out.gain;
      this.voiceSpatialDoppler[i] = out.doppler;
    }
  }

  /** Smoothly release a voice (or cut immediately if `immediate` is true). Stale handles are ignored. */
  stopVoice(handle: number, immediate = false): void {
    const slot = this.resolveSlot(handle, false);
    if (slot === -1) return;
    if (immediate) {
      this.hardCutSlot(slot);
    } else {
      this.voiceState[slot] = STATE_RELEASING;
      this.voiceTargetEnv[slot] = 0;
    }
  }

  stopAll(): void {
    this.voiceState.fill(STATE_FREE);
    this.voiceSample.fill(null);
    this.voiceSpatial.fill(0);
    this.voiceLastL.fill(0);
    this.voiceLastR.fill(0);
    this.declickL.fill(0);
    this.declickR.fill(0);
  }

  /** Render one voice (active or releasing) into `outL`/`outR`. Useful for isolated tests. */
  renderVoiceTo(handle: number, outL: Float32Array, outR: Float32Array): void {
    const slot = this.resolveSlot(handle, true);
    if (slot === -1) return;
    const sample = this.voiceSample[slot];
    if (!sample) return;
    this.mixVoice(slot, sample, outL, outR, outL.length);
  }

  /** Render all active/releasing voices and bus de-click tails into their assigned stereo buses. */
  renderAll(buses: BusBuffers, count: number): void {
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceState[i] === STATE_FREE) continue;
      const sample = this.voiceSample[i];
      if (!sample) continue;
      const busId = BUS_IDS[this.voiceBusIdx[i]!]!;
      const bus = buses[busId];
      this.mixVoice(i, sample, bus.left, bus.right, count);
    }

    // Apply short de-click tails for any hard-cut/evicted voices
    const decay = this.declickDecay;
    for (let b = 0; b < BUS_IDS.length; b++) {
      let dL = this.declickL[b]!;
      let dR = this.declickR[b]!;
      if (dL === 0 && dR === 0) continue;
      const bus = buses[BUS_IDS[b]!];
      const bL = bus.left;
      const bR = bus.right;
      for (let i = 0; i < count; i++) {
        dL *= decay;
        dR *= decay;
        bL[i] = bL[i]! + dL;
        bR[i] = bR[i]! + dR;
      }
      this.declickL[b] = flushDenormal(dL);
      this.declickR[b] = flushDenormal(dR);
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
    const sr = Number.isFinite(sample.sampleRate) && sample.sampleRate > 0 ? sample.sampleRate : this.sampleRate;
    const srRatio = sr / this.sampleRate;
    const isLoop = this.voiceLoop[slot] === 1;

    const loopStart = clamp(Math.floor(finiteOr(sample.loopStart, 0)), 0, Math.max(0, len - 2));
    const rawEnd = finiteOr(sample.loopEnd, len - 1);
    const loopEnd = clamp(rawEnd > loopStart ? Math.floor(rawEnd) : len - 1, loopStart + 1, len - 1);
    const loopLen = loopEnd - loopStart;
    const requestedXfade = Math.max(
      0,
      Math.floor(finiteOr(sample.crossfadeSamples ?? Math.round(0.04 * sr), Math.round(0.04 * sr))),
    );
    const hasLeadIn = loopStart >= requestedXfade && requestedXfade > 0;
    const xfade = Math.min(requestedXfade, Math.floor(loopLen * 0.45));

    const pSmooth = this.paramSmoothCoeff;
    const isReleasing = this.voiceState[slot] === STATE_RELEASING;
    const envCoeff = isReleasing ? this.releaseCoeff : this.attackCoeff;

    let pos = this.voicePos[slot]!;
    let rate = this.voiceRate[slot]!;
    const targetRate = this.voiceTargetRate[slot]! * this.voiceSpatialDoppler[slot]!;
    let gain = this.voiceGain[slot]!;
    const targetGain = this.voiceTargetGain[slot]! * this.voiceSpatialGain[slot]!;
    let env = this.voiceEnv[slot]!;
    const targetEnv = this.voiceTargetEnv[slot]!;
    let pan = this.voicePan[slot]!;
    const targetPan = this.voiceTargetPan[slot]!;
    let cachedPan = this.voiceCachedPan[slot]!;
    let panL = this.voicePanL[slot]!;
    let panR = this.voicePanR[slot]!;
    let lastL = 0;
    let lastR = 0;

    for (let i = 0; i < count; i++) {
      rate += (targetRate - rate) * pSmooth;
      gain += (targetGain - gain) * pSmooth;
      env += (targetEnv - env) * envCoeff;
      pan += (targetPan - pan) * pSmooth;

      if (Math.abs(pan - cachedPan) > 1e-4) {
        const angle = (pan + 1) * (Math.PI * 0.25);
        panL = Math.cos(angle);
        panR = Math.sin(angle);
        cachedPan = pan;
      }

      if (isReleasing && env < 1e-4) {
        this.voiceState[slot] = STATE_FREE;
        this.voiceSample[slot] = null;
        this.voiceSpatial[slot] = 0;
        lastL = 0;
        lastR = 0;
        break;
      }

      const step = rate * srRatio;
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
          this.voiceState[slot] = STATE_FREE;
          this.voiceSample[slot] = null;
          this.voiceSpatial[slot] = 0;
          lastL = 0;
          lastR = 0;
          break;
        }
        sL = readInt16Linear(leftBuf, pos);
        sR = rightBuf ? readInt16Linear(rightBuf, pos) : sL;
        pos += step;
      }

      const amp = gain * env;
      if (rightBuf) {
        lastL = sL * amp * panL * Math.SQRT2;
        lastR = sR * amp * panR * Math.SQRT2;
      } else {
        lastL = sL * amp * panL;
        lastR = sR * amp * panR;
      }
      outL[i] = outL[i]! + lastL;
      outR[i] = outR[i]! + lastR;
    }

    this.voicePos[slot] = pos;
    this.voiceRate[slot] = rate;
    this.voiceGain[slot] = gain;
    this.voiceEnv[slot] = flushDenormal(env);
    this.voicePan[slot] = pan;
    this.voiceCachedPan[slot] = cachedPan;
    this.voicePanL[slot] = panL;
    this.voicePanR[slot] = panR;
    this.voiceLastL[slot] = lastL;
    this.voiceLastR[slot] = lastR;
  }
}
