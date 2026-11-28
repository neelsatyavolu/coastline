/** 32-voice worklet-safe Int16 sample player: generation handles, protected loops, click-free fades, spatialisation, per-car eviction. */

import { clamp, finiteOr, flushDenormal, isSubnormalNumber } from '../dsp/primitives';
import type { BusBuffers, BusId, CarId, ListenerState, LoadedSample, Vec3 } from '../types';

const INT16_SCALE = 1 / 32768;
const SPEED_OF_SOUND = 343;
const SUBNORMAL_F32 = 1.17549435e-38;
export const MAX_SAMPLE_VOICES = 32;

const STATE_FREE = 0;
const STATE_ACTIVE = 1;
const STATE_RELEASING = 2;

const BUS_IDS: readonly BusId[] = ['engine', 'chassis', 'impact', 'world', 'ambience', 'ui', 'radio'];

function busToIndex(bus: BusId): number {
  for (let i = 0; i < BUS_IDS.length; i++) {
    if (BUS_IDS[i] === bus) return i;
  }
  return 3;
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
  /** When true, renderAll() skips this voice so a module can render it mono through its own SpatialProcessor. */
  readonly manualRender?: boolean;
}

/**
 * Pure-TS 32-voice sample player running inside SoundGraph.
 * Struct-of-Arrays layout + inlined sample interpolation and spatial updates guarantee
 * zero steady-state heap allocations across mono/stereo/24k/48k and spatial voices.
 */
export class SamplePlayer {
  private readonly samples = new Map<string, LoadedSample>();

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

  // Per-voice 3D spatial state (flat TypedArrays -> zero boxing)
  private readonly voiceSpatial = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceSpatialInit = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceRendered = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voiceManual = new Uint8Array(MAX_SAMPLE_VOICES);
  private readonly voicePosX = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePosY = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voicePosZ = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceVelX = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceVelY = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceVelZ = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceDRef = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceSpatialGain = new Float32Array(MAX_SAMPLE_VOICES);
  private readonly voiceSpatialDoppler = new Float32Array(MAX_SAMPLE_VOICES);

  // Per-bus de-click decay tails for abrupt eviction / voice stealing
  private readonly declickL = new Float64Array(BUS_IDS.length);
  private readonly declickR = new Float64Array(BUS_IDS.length);

  private decodedBytes = 0;
  private playCounter = 0;
  private nextGen = 1;

  private readonly paramSmoothCoeff: number;
  private readonly attackCoeff: number;
  private readonly releaseCoeff: number;
  private readonly declickDecay: number;

  constructor(private readonly sampleRate: number) {
    this.paramSmoothCoeff = 1 - Math.exp(-1 / (0.005 * sampleRate));
    this.attackCoeff = 1 - Math.exp(-3 / (0.003 * sampleRate));
    this.releaseCoeff = 1 - Math.exp(-3 / (0.005 * sampleRate));
    this.declickDecay = Math.exp(-1 / (0.002 * sampleRate));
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
    this.voiceSpatialInit[slot] = 0;
    this.voiceRendered[slot] = 0;
    this.voiceManual[slot] = 0;
    this.voiceLastL[slot] = 0;
    this.voiceLastR[slot] = 0;
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      const g = this.voiceGain[i]!;
      const e = this.voiceEnv[i]!;
      if ((g !== 0 && Math.abs(g) < SUBNORMAL_F32) || (e !== 0 && Math.abs(e) < SUBNORMAL_F32)) return true;
    }
    for (let b = 0; b < BUS_IDS.length; b++) {
      if (isSubnormalNumber(this.declickL[b]!) || isSubnormalNumber(this.declickR[b]!)) return true;
    }
    return false;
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

  isActiveOrReleasing(handle: number): boolean {
    return this.resolveSlot(handle, true) !== -1;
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
        if (age < oldestReleasingAge) { oldestReleasingAge = age; oldestReleasing = i; }
        continue;
      }
      const p = this.voicePriority[i]!;
      if (p <= priority && (p < stealPriority || (p === stealPriority && age < stealAge))) {
        stealPriority = p; stealAge = age; stealCandidate = i;
      }
    }

    if (slot === -1) {
      if (oldestReleasing !== -1) { slot = oldestReleasing; this.hardCutSlot(slot); }
      else if (stealCandidate !== -1) { slot = stealCandidate; this.hardCutSlot(slot); }
      else return -1;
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
    this.voiceRendered[slot] = 0;
    this.voiceManual[slot] = opts.manualRender ? 1 : 0;
    this.voiceLoop[slot] = isLoop ? 1 : 0;
    this.voiceAge[slot] = ++this.playCounter;

    if (opts.spatial) {
      this.voiceSpatial[slot] = 1;
      this.voiceSpatialInit[slot] = 1; // Snap gain/pan/rate on first spatial update (no loud centre onset burst)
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
      this.voiceSpatialInit[slot] = 0;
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

  /** Zero-float-arg voice param update reading [gain, rate] from a Float64Array slot. */
  setVoiceParamsFrom(handle: number, buf: Float64Array, offset: number): void {
    const slot = this.resolveSlot(handle, false);
    if (slot === -1) return;
    const rawG = buf[offset]!;
    if (rawG - rawG === 0) this.voiceTargetGain[slot] = rawG < 0 ? 0 : rawG;
    const rawR = buf[offset + 1]!;
    if (rawR - rawR === 0) this.voiceTargetRate[slot] = rawR < 0.1 ? 0.1 : rawR > 8 ? 8 : rawR;
  }

  /** Zero-float-arg voice param update reading [gain, rate, pan] from a Float64Array slot. */
  setVoiceParamsPanFrom(handle: number, buf: Float64Array, offset: number): void {
    const slot = this.resolveSlot(handle, false);
    if (slot === -1) return;
    const rawG = buf[offset]!;
    if (rawG - rawG === 0) this.voiceTargetGain[slot] = rawG < 0 ? 0 : rawG;
    const rawR = buf[offset + 1]!;
    if (rawR - rawR === 0) this.voiceTargetRate[slot] = rawR < 0.1 ? 0.1 : rawR > 8 ? 8 : rawR;
    const rawP = buf[offset + 2]!;
    if (rawP - rawP === 0) this.voiceTargetPan[slot] = rawP < -1 ? -1 : rawP > 1 ? 1 : rawP;
  }

  /** Update 3D position/velocity for a spatialised voice (zero allocation). */
  setVoiceSpatial(handle: number, pos: Vec3, vel?: Vec3, dRef?: number): void {
    const slot = this.resolveSlot(handle, false);
    if (slot === -1) return;
    const wasSpatial = this.voiceSpatial[slot] === 1;
    this.voiceSpatial[slot] = 1;
    // Snap only if the voice has not rendered yet; mid-playback spatialisation must ramp smoothly
    if (!wasSpatial && this.voiceRendered[slot] === 0) this.voiceSpatialInit[slot] = 1;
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

  /** Inline zero-allocation 3D spatial update for all spatialised voices; snaps newly started voices on first tick. */
  updateSpatial(listener: ListenerState): void {
    const lpx = listener.pos[0] - listener.pos[0] === 0 ? listener.pos[0] : 0;
    const lpy = listener.pos[1] - listener.pos[1] === 0 ? listener.pos[1] : 0;
    const lpz = listener.pos[2] - listener.pos[2] === 0 ? listener.pos[2] : 0;
    const lvx = listener.vel[0] - listener.vel[0] === 0 ? listener.vel[0] : 0;
    const lvy = listener.vel[1] - listener.vel[1] === 0 ? listener.vel[1] : 0;
    const lvz = listener.vel[2] - listener.vel[2] === 0 ? listener.vel[2] : 0;
    const rx = listener.right[0] - listener.right[0] === 0 ? listener.right[0] : 1;
    const ry = listener.right[1] - listener.right[1] === 0 ? listener.right[1] : 0;
    const rz = listener.right[2] - listener.right[2] === 0 ? listener.right[2] : 0;

    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceState[i] === STATE_FREE || this.voiceSpatial[i] === 0) continue;
      const dx = this.voicePosX[i]! - lpx;
      const dy = this.voicePosY[i]! - lpy;
      const dz = this.voicePosZ[i]! - lpz;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      let nx = 0, ny = 0, nz = -1;
      if (dist > 1e-5) {
        const inv = 1 / dist;
        nx = dx * inv; ny = dy * inv; nz = dz * inv;
      }

      const rightDot = rx * nx + ry * ny + rz * nz;
      const clampedRight = rightDot < -1 ? -1 : rightDot > 1 ? 1 : rightDot;
      const collapse = dist >= 3 ? 1 : dist / 3;
      const pan = clampedRight * collapse;
      const dRef = this.voiceDRef[i]!;
      const gain = 1 / (1 + Math.pow(dist / dRef, 1.35));

      const vL = lvx * nx + lvy * ny + lvz * nz;
      const vS = this.voiceVelX[i]! * nx + this.voiceVelY[i]! * ny + this.voiceVelZ[i]! * nz;
      const denom = SPEED_OF_SOUND + vS;
      const safeDenom = denom > 40 ? denom : 40;
      const rawDopp = (SPEED_OF_SOUND + vL) / safeDenom;
      const doppler = rawDopp < 0.65 ? 0.65 : rawDopp > 1.55 ? 1.55 : rawDopp;

      this.voiceTargetPan[i] = pan;
      this.voiceSpatialGain[i] = gain;
      this.voiceSpatialDoppler[i] = doppler;

      // Snap gain, pan, and rate immediately on first spatial tick so far sources don't blast centre at onset
      if (this.voiceSpatialInit[i] === 1) {
        this.voiceSpatialInit[i] = 0;
        this.voicePan[i] = pan;
        this.voiceCachedPan[i] = pan;
        const angle = (pan + 1) * (Math.PI * 0.25);
        this.voicePanL[i] = Math.cos(angle);
        this.voicePanR[i] = Math.sin(angle);
        this.voiceGain[i] = this.voiceTargetGain[i]! * gain;
        this.voiceRate[i] = this.voiceTargetRate[i]! * doppler;
      }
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
    this.voiceSpatialInit.fill(0);
    this.voiceRendered.fill(0);
    this.voiceManual.fill(0);
    this.voiceLastL.fill(0);
    this.voiceLastR.fill(0);
    this.declickL.fill(0);
    this.declickR.fill(0);
  }

  renderVoiceTo(handle: number, outL: Float32Array, outR: Float32Array): void {
    const slot = this.resolveSlot(handle, true);
    if (slot === -1) return;
    const sample = this.voiceSample[slot];
    if (!sample) return;
    this.mixVoice(slot, sample, outL, outR, outL.length);
  }

  /** Render a voice mono (unity gain, no pan) into outMono[0..count-1], overwriting outMono. Returns true if active. */
  renderVoiceMono(handle: number, outMono: Float32Array, count: number): boolean {
    const slot = this.resolveSlot(handle, true);
    if (slot === -1) {
      outMono.fill(0, 0, count);
      return false;
    }
    const sample = this.voiceSample[slot];
    if (!sample) {
      outMono.fill(0, 0, count);
      return false;
    }
    const leftBuf = sample.left;
    const rightBuf = sample.right;
    const len = leftBuf.length;
    const maxIdx = len - 1;
    const sr = sample.sampleRate - sample.sampleRate === 0 && sample.sampleRate > 0 ? sample.sampleRate : this.sampleRate;
    const srRatio = sr / this.sampleRate;
    const isLoop = this.voiceLoop[slot] === 1;

    const rawLS = sample.loopStart - sample.loopStart === 0 ? Math.floor(sample.loopStart) : 0;
    const loopStart = rawLS < 0 ? 0 : rawLS > maxIdx - 1 ? Math.max(0, maxIdx - 1) : rawLS;
    const rawLE = sample.loopEnd - sample.loopEnd === 0 ? Math.floor(sample.loopEnd) : maxIdx;
    const loopEnd = rawLE > loopStart ? (rawLE > maxIdx ? maxIdx : rawLE) : maxIdx;
    const loopLen = loopEnd - loopStart;
    const defXfade = Math.round(0.04 * sr);
    const reqXf = sample.crossfadeSamples !== undefined && sample.crossfadeSamples - sample.crossfadeSamples === 0
      ? Math.max(0, Math.floor(sample.crossfadeSamples))
      : defXfade;
    const hasLeadIn = loopStart >= reqXf && reqXf > 0;
    const maxXf = Math.floor(loopLen * 0.45);
    const xfade = reqXf < maxXf ? reqXf : maxXf;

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
    let lastM = 0;

    for (let i = 0; i < count; i++) {
      rate += (targetRate - rate) * pSmooth;
      gain += (targetGain - gain) * pSmooth;
      env += (targetEnv - env) * envCoeff;

      if (isReleasing && env < 1e-4) {
        this.voiceState[slot] = STATE_FREE;
        this.voiceSample[slot] = null;
        this.voiceSpatial[slot] = 0;
        this.voiceSpatialInit[slot] = 0;
        this.voiceManual[slot] = 0;
        lastM = 0;
        for (let j = i; j < count; j++) outMono[j] = 0;
        break;
      }

      const step = rate * srRatio;
      let sM = 0;
      if (isLoop && loopLen > 2) {
        if (pos >= loopEnd) {
          pos = hasLeadIn ? loopStart + ((pos - loopEnd) % loopLen) : loopStart + xfade + ((pos - loopEnd) % Math.max(1, loopLen - xfade));
        }
        const xfadeStart = loopEnd - xfade;
        if (xfade > 1 && pos >= xfadeStart) {
          const t = (pos - xfadeStart) / xfade;
          const fadeIn = 0.5 - 0.5 * Math.cos(Math.PI * t), fadeOut = 1 - fadeIn;
          const wp = hasLeadIn ? loopStart - xfade + (pos - xfadeStart) : loopStart + (pos - xfadeStart);
          const p0 = pos <= 0 ? 0 : pos >= maxIdx ? maxIdx : Math.floor(pos), pf = pos <= 0 || pos >= maxIdx ? 0 : pos - p0;
          const w0 = wp <= 0 ? 0 : wp >= maxIdx ? maxIdx : Math.floor(wp), wf = wp <= 0 || wp >= maxIdx ? 0 : wp - w0;
          const p1 = p0 < maxIdx ? p0 + 1 : maxIdx, w1 = w0 < maxIdx ? w0 + 1 : maxIdx;
          const aL = (leftBuf[p0]! + (leftBuf[p1]! - leftBuf[p0]!) * pf) * INT16_SCALE;
          const bL = (leftBuf[w0]! + (leftBuf[w1]! - leftBuf[w0]!) * wf) * INT16_SCALE;
          const sL = aL * fadeOut + bL * fadeIn;
          if (rightBuf) {
            const aR = (rightBuf[p0]! + (rightBuf[p1]! - rightBuf[p0]!) * pf) * INT16_SCALE;
            const bR = (rightBuf[w0]! + (rightBuf[w1]! - rightBuf[w0]!) * wf) * INT16_SCALE;
            sM = 0.5 * (sL + aR * fadeOut + bR * fadeIn);
          } else {
            sM = sL;
          }
        } else {
          const p0 = pos <= 0 ? 0 : pos >= maxIdx ? maxIdx : Math.floor(pos), pf = pos <= 0 || pos >= maxIdx ? 0 : pos - p0;
          const p1 = p0 < maxIdx ? p0 + 1 : maxIdx;
          const sL = (leftBuf[p0]! + (leftBuf[p1]! - leftBuf[p0]!) * pf) * INT16_SCALE;
          sM = rightBuf ? 0.5 * (sL + (rightBuf[p0]! + (rightBuf[p1]! - rightBuf[p0]!) * pf) * INT16_SCALE) : sL;
        }
        pos += step;
        if (pos >= loopEnd) pos = hasLeadIn ? loopStart + (pos - loopEnd) : loopStart + xfade + (pos - loopEnd);
      } else {
        if (pos >= maxIdx) {
          this.voiceState[slot] = STATE_FREE; this.voiceSample[slot] = null;
          this.voiceSpatial[slot] = 0; this.voiceSpatialInit[slot] = 0; this.voiceManual[slot] = 0;
          lastM = 0;
          for (let j = i; j < count; j++) outMono[j] = 0;
          break;
        }
        const p0 = pos <= 0 ? 0 : Math.floor(pos), pf = pos <= 0 ? 0 : pos - p0;
        const p1 = p0 < maxIdx ? p0 + 1 : maxIdx;
        const sL = (leftBuf[p0]! + (leftBuf[p1]! - leftBuf[p0]!) * pf) * INT16_SCALE;
        sM = rightBuf ? 0.5 * (sL + (rightBuf[p0]! + (rightBuf[p1]! - rightBuf[p0]!) * pf) * INT16_SCALE) : sL;
        pos += step;
      }

      lastM = sM * gain * env;
      outMono[i] = lastM;
    }

    if (count > 0) this.voiceRendered[slot] = 1;
    this.voicePos[slot] = pos;
    this.voiceRate[slot] = rate;
    this.voiceGain[slot] = flushDenormal(gain);
    this.voiceEnv[slot] = flushDenormal(env);
    this.voiceLastL[slot] = lastM;
    this.voiceLastR[slot] = lastM;
    return true;
  }

  renderAll(buses: BusBuffers, count: number): void {
    for (let i = 0; i < MAX_SAMPLE_VOICES; i++) {
      if (this.voiceState[i] === STATE_FREE || this.voiceManual[i] === 1) continue;
      const sample = this.voiceSample[i];
      if (!sample) continue;
      const busId = BUS_IDS[this.voiceBusIdx[i]!]!;
      const bus = buses[busId];
      this.mixVoice(i, sample, bus.left, bus.right, count);
    }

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
    const maxIdx = len - 1;
    const sr = sample.sampleRate - sample.sampleRate === 0 && sample.sampleRate > 0 ? sample.sampleRate : this.sampleRate;
    const srRatio = sr / this.sampleRate;
    const isLoop = this.voiceLoop[slot] === 1;

    const rawLS = sample.loopStart - sample.loopStart === 0 ? Math.floor(sample.loopStart) : 0;
    const loopStart = rawLS < 0 ? 0 : rawLS > maxIdx - 1 ? Math.max(0, maxIdx - 1) : rawLS;
    const rawLE = sample.loopEnd - sample.loopEnd === 0 ? Math.floor(sample.loopEnd) : maxIdx;
    const loopEnd = rawLE > loopStart ? (rawLE > maxIdx ? maxIdx : rawLE) : maxIdx;
    const loopLen = loopEnd - loopStart;
    const defXfade = Math.round(0.04 * sr);
    const reqXf = sample.crossfadeSamples !== undefined && sample.crossfadeSamples - sample.crossfadeSamples === 0
      ? Math.max(0, Math.floor(sample.crossfadeSamples))
      : defXfade;
    const hasLeadIn = loopStart >= reqXf && reqXf > 0;
    const maxXf = Math.floor(loopLen * 0.45);
    const xfade = reqXf < maxXf ? reqXf : maxXf;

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
        this.voiceSpatialInit[slot] = 0;
        this.voiceManual[slot] = 0;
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
          const wrapPos = hasLeadIn ? loopStart - xfade + (pos - xfadeStart) : loopStart + (pos - xfadeStart);

          // Inlined linear Int16 interpolation (avoids Float64 helper call boxing)
          let aL = 0, bL = 0;
          if (pos <= 0) aL = leftBuf[0]! * INT16_SCALE;
          else if (pos >= maxIdx) aL = leftBuf[maxIdx]! * INT16_SCALE;
          else { const p0 = Math.floor(pos), f = pos - p0; aL = (leftBuf[p0]! + (leftBuf[p0 + 1]! - leftBuf[p0]!) * f) * INT16_SCALE; }

          if (wrapPos <= 0) bL = leftBuf[0]! * INT16_SCALE;
          else if (wrapPos >= maxIdx) bL = leftBuf[maxIdx]! * INT16_SCALE;
          else { const w0 = Math.floor(wrapPos), f = wrapPos - w0; bL = (leftBuf[w0]! + (leftBuf[w0 + 1]! - leftBuf[w0]!) * f) * INT16_SCALE; }
          sL = aL * fadeOut + bL * fadeIn;

          if (rightBuf) {
            let aR = 0, bR = 0;
            if (pos <= 0) aR = rightBuf[0]! * INT16_SCALE;
            else if (pos >= maxIdx) aR = rightBuf[maxIdx]! * INT16_SCALE;
            else { const p0 = Math.floor(pos), f = pos - p0; aR = (rightBuf[p0]! + (rightBuf[p0 + 1]! - rightBuf[p0]!) * f) * INT16_SCALE; }

            if (wrapPos <= 0) bR = rightBuf[0]! * INT16_SCALE;
            else if (wrapPos >= maxIdx) bR = rightBuf[maxIdx]! * INT16_SCALE;
            else { const w0 = Math.floor(wrapPos), f = wrapPos - w0; bR = (rightBuf[w0]! + (rightBuf[w0 + 1]! - rightBuf[w0]!) * f) * INT16_SCALE; }
            sR = aR * fadeOut + bR * fadeIn;
          } else {
            sR = sL;
          }
        } else {
          if (pos <= 0) {
            sL = leftBuf[0]! * INT16_SCALE;
            sR = rightBuf ? rightBuf[0]! * INT16_SCALE : sL;
          } else if (pos >= maxIdx) {
            sL = leftBuf[maxIdx]! * INT16_SCALE;
            sR = rightBuf ? rightBuf[maxIdx]! * INT16_SCALE : sL;
          } else {
            const p0 = Math.floor(pos);
            const f = pos - p0;
            sL = (leftBuf[p0]! + (leftBuf[p0 + 1]! - leftBuf[p0]!) * f) * INT16_SCALE;
            sR = rightBuf ? (rightBuf[p0]! + (rightBuf[p0 + 1]! - rightBuf[p0]!) * f) * INT16_SCALE : sL;
          }
        }
        pos += step;
        if (pos >= loopEnd) {
          pos = hasLeadIn ? loopStart + (pos - loopEnd) : loopStart + xfade + (pos - loopEnd);
        }
      } else {
        if (pos >= maxIdx) {
          this.voiceState[slot] = STATE_FREE;
          this.voiceSample[slot] = null;
          this.voiceSpatial[slot] = 0;
          this.voiceSpatialInit[slot] = 0;
          this.voiceManual[slot] = 0;
          lastL = 0;
          lastR = 0;
          break;
        }
        if (pos <= 0) {
          sL = leftBuf[0]! * INT16_SCALE;
          sR = rightBuf ? rightBuf[0]! * INT16_SCALE : sL;
        } else {
          const p0 = Math.floor(pos);
          const f = pos - p0;
          sL = (leftBuf[p0]! + (leftBuf[p0 + 1]! - leftBuf[p0]!) * f) * INT16_SCALE;
          sR = rightBuf ? (rightBuf[p0]! + (rightBuf[p0 + 1]! - rightBuf[p0]!) * f) * INT16_SCALE : sL;
        }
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

    if (count > 0) this.voiceRendered[slot] = 1;
    this.voicePos[slot] = pos;
    this.voiceRate[slot] = rate;
    this.voiceGain[slot] = flushDenormal(gain);
    this.voiceEnv[slot] = flushDenormal(env);
    this.voicePan[slot] = pan;
    this.voiceCachedPan[slot] = cachedPan;
    this.voicePanL[slot] = panL;
    this.voicePanR[slot] = panR;
    this.voiceLastL[slot] = lastL;
    this.voiceLastR[slot] = lastR;
  }
}
