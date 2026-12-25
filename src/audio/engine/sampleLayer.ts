/** Zero-allocation multi-RPM recorded engine sample layer manager & loudness matcher for EngineRig. */

import { flushDenormal, isSubnormalNumber, SmoothedBiquad } from '../dsp/primitives';
import type { PlaySampleOptions, SamplePlayer } from '../samples/player';
import type { BusBuffers, LoadedSample } from '../types';
import type { CarId } from '../../car/catalog/types';
import type { EngineRecipe } from './recipes';
import { sampleCarOf } from '../samples/manifest';

const INT16_SCALE = 1 / 32768;
const MAX_SAMPLE_BLEND = 0.54;
const MIN_PITCH_RATIO = 0.55;
const MAX_PITCH_RATIO = 1.85;

interface IndexedBand {
  readonly id: string;
  readonly rpm: number;
  readonly load: 'on' | 'off';
  readonly rms: number;
  readonly monoScale: number;
}

interface MutablePlayOpts {
  bus: 'engine';
  gain: number;
  rate: number;
  pan: number;
  loop: boolean;
  priority: number;
}

function measureBandRms(sample: LoadedSample): number {
  const buf = sample.left;
  const start = Math.max(0, Math.min(buf.length - 1, sample.loopStart));
  const end = sample.loopEnd > start && sample.loopEnd <= buf.length ? sample.loopEnd : buf.length;
  const step = Math.max(1, Math.floor((end - start) / 4096));
  let sum = 0, count = 0;
  for (let i = start; i < end; i += step) {
    const v = buf[i]! * INT16_SCALE;
    sum += v * v;
    count++;
  }
  return count > 0 ? Math.max(0.025, Math.sqrt(sum / count)) : 0.15;
}

/** Raised-cosine coverage envelope for a recorded RPM band (smooth handoff to synthesis outside pitch limits). */
export function bandCoverage(rawRatio: number): number {
  if (rawRatio <= 0.48 || rawRatio >= 1.95) return 0;
  if (rawRatio >= 0.65 && rawRatio <= 1.55) return 1;
  if (rawRatio < 0.65) {
    const t = (rawRatio - 0.48) / 0.17;
    return 0.5 - 0.5 * Math.cos(Math.PI * t);
  }
  const t = (1.95 - rawRatio) / 0.40;
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

/**
 * Manages up to 4 concurrent SamplePlayer voices (2 bracketing on-load + 2 bracketing off-load)
 * with smooth 250 ms blend ramps, band-index continuity (zero retriggers on band crossings),
 * load-tracked anti-imaging filtering, and RMS-locked equal-power synthesis compensation.
 */
export class EngineSampleLayer {
  private readonly samples?: SamplePlayer;
  private readonly sampleLpL: SmoothedBiquad;
  private readonly sampleLpR: SmoothedBiquad;
  private readonly blendCoeff: number;

  private carId: CarId = 'gt3';
  private lastDecodedBytes = -1;
  private onBands: IndexedBand[] = [];
  private offBands: IndexedBand[] = [];
  hasShiftDctSample = false;
  hasStartV8Sample = false;
  hasBackfire1 = false;
  hasBackfire2 = false;
  hasBackfire3 = false;

  private readonly slotHandle = new Int32Array(4).fill(-1);
  private readonly slotBandIdx = new Int32Array(4).fill(-1);
  private readonly desiredIdx = new Int32Array(4).fill(-1);
  private readonly desiredGain = new Float64Array(4);
  private readonly desiredRate = new Float64Array(4);
  private readonly state = new Float64Array(6); // [0]:blend, [1]:synthComp, [2]:scratchW, [3]:scratchCov, [4..5]:voiceGain/Rate
  private readonly lpScratch = new Float64Array(2);
  private readonly playOpts: readonly MutablePlayOpts[];

  constructor(sampleRate: number, samples?: SamplePlayer) {
    this.samples = samples;
    this.sampleLpL = new SmoothedBiquad('lowpass', sampleRate, 3800, 0.7071, 0, 0.02);
    this.sampleLpR = new SmoothedBiquad('lowpass', sampleRate, 3800, 0.7071, 0, 0.02);
    this.blendCoeff = 1 - Math.exp(-3 / (0.25 * sampleRate));
    this.state[1] = 1;
    this.playOpts = [0, 1, 2, 3].map(() => ({
      bus: 'engine' as const, gain: 0, rate: 1, pan: 0, loop: true, priority: 120,
    }));
  }

  get synthComp(): number {
    return this.state[1]!;
  }

  setCar(id: CarId): void {
    this.releaseVoices(true);
    this.carId = id;
    this.lastDecodedBytes = -1;
    this.state[0] = 0;
    this.state[1] = 1;
    this.sampleLpL.snap(3800, 0.7071, 0);
    this.sampleLpR.snap(3800, 0.7071, 0);
    this.sampleLpL.reset();
    this.sampleLpR.reset();
  }

  hasSubnormalState(): boolean {
    return (
      isSubnormalNumber(this.state[0]!) ||
      this.sampleLpL.hasSubnormalState() ||
      this.sampleLpR.hasSubnormalState()
    );
  }

  releaseVoices(immediate: boolean): void {
    if (!this.samples) return;
    for (let i = 0; i < 4; i++) {
      const h = this.slotHandle[i]!;
      if (h >= 64) this.samples.stopVoice(h, immediate);
      this.slotHandle[i] = -1;
      this.slotBandIdx[i] = -1;
    }
  }

  private syncBands(): void {
    if (!this.samples) return;
    this.lastDecodedBytes = this.samples.getDecodedBytes();
    const list = this.samples.getSamplesForCar(sampleCarOf(this.carId));

    const onList: IndexedBand[] = [];
    const offList: IndexedBand[] = [];
    for (let i = 0; i < list.length; i++) {
      const smp = list[i]!;
      if (!smp.rpm || smp.rpm <= 0) continue;
      // Mono SamplePlayer voices at pan=0 output cos(pi/4)=1/sqrt(2) per channel; multiply by sqrt(2) to match synth RMS
      const entry: IndexedBand = {
        id: smp.id, rpm: smp.rpm, load: smp.load === 'off' ? 'off' : 'on',
        rms: measureBandRms(smp), monoScale: smp.right ? 1 : Math.SQRT2,
      };
      if (entry.load === 'off') offList.push(entry);
      else onList.push(entry);
    }
    onList.sort((a, b) => a.rpm - b.rpm);
    offList.sort((a, b) => a.rpm - b.rpm);

    this.onBands = onList;
    this.offBands = offList;
    this.hasShiftDctSample = this.samples.hasSample('shift_dct');
    this.hasStartV8Sample = this.samples.hasSample('start_v8');
    this.hasBackfire1 = this.samples.hasSample('backfire_1');
    this.hasBackfire2 = this.samples.hasSample('backfire_2');
    this.hasBackfire3 = this.samples.hasSample('backfire_3');

    for (let i = 0; i < 4; i++) {
      const h = this.slotHandle[i]!;
      if (h >= 64 && !this.samples.isPlaying(h)) { this.slotHandle[i] = -1; this.slotBandIdx[i] = -1; }
    }
    if (onList.length === 0) {
      for (let i = 0; i < 2; i++) {
        if (this.slotHandle[i]! >= 64) this.samples.stopVoice(this.slotHandle[i]!, false);
        this.slotHandle[i] = -1; this.slotBandIdx[i] = -1;
      }
    }
    if (offList.length === 0) {
      for (let i = 2; i < 4; i++) {
        if (this.slotHandle[i]! >= 64) this.samples.stopVoice(this.slotHandle[i]!, false);
        this.slotHandle[i] = -1; this.slotBandIdx[i] = -1;
      }
    }
  }

  private fillBracket(
    bands: readonly IndexedBand[],
    slotBase: number,
    rigState: Float64Array,
    rpmIdx: number,
    rmsIdx: number,
  ): void {
    const n = bands.length;
    const loadWeight = this.state[2]!;
    const rpm = rigState[rpmIdx]!;
    const rawRms = rigState[rmsIdx]!;
    const synthRms = rawRms > 0.002 ? rawRms : 0.002;

    this.desiredIdx[slotBase] = -1;
    this.desiredIdx[slotBase + 1] = -1;
    this.desiredGain[slotBase] = 0;
    this.desiredGain[slotBase + 1] = 0;
    this.desiredRate[slotBase] = 1;
    this.desiredRate[slotBase + 1] = 1;
    this.state[3] = 0;
    if (n === 0 || loadWeight <= 1e-4 || rpm <= 10) return;

    let lo = 0, hi = n - 1;
    if (n === 1 || rpm <= bands[0]!.rpm) { lo = 0; hi = 0; }
    else if (rpm >= bands[n - 1]!.rpm) { lo = n - 1; hi = n - 1; }
    else {
      for (let i = 0; i < n - 1; i++) {
        if (rpm >= bands[i]!.rpm && rpm <= bands[i + 1]!.rpm) { lo = i; hi = i + 1; break; }
      }
    }

    if (lo === hi) {
      const b = bands[lo]!;
      const rawRatio = rpm / b.rpm;
      const cov = bandCoverage(rawRatio);
      if (cov <= 1e-4) return;
      const nRaw = (synthRms / b.rms) * b.monoScale * 0.98;
      const norm = nRaw < 0.01 ? 0.01 : nRaw > 2.4 ? 2.4 : nRaw;
      const rate = rawRatio < MIN_PITCH_RATIO ? MIN_PITCH_RATIO : rawRatio > MAX_PITCH_RATIO ? MAX_PITCH_RATIO : rawRatio;
      this.desiredIdx[slotBase] = lo;
      this.desiredGain[slotBase] = cov * loadWeight * norm;
      this.desiredRate[slotBase] = rate;
      this.state[3] = cov;
      return;
    }

    const bLo = bands[lo]!, bHi = bands[hi]!;
    const tRaw = (rpm - bLo.rpm) / Math.max(1, bHi.rpm - bLo.rpm);
    const t = tRaw < 0 ? 0 : tRaw > 1 ? 1 : tRaw;
    const wLo = Math.cos(t * Math.PI * 0.5);
    const wHi = Math.sin(t * Math.PI * 0.5);
    const rLo = rpm / bLo.rpm, rHi = rpm / bHi.rpm;
    const covLo = bandCoverage(rLo), covHi = bandCoverage(rHi);
    const totalCov = Math.min(1, Math.sqrt(wLo * wLo * covLo * covLo + wHi * wHi * covHi * covHi));
    if (totalCov <= 1e-4) return;

    if (wLo * covLo > 1e-4) {
      const nRaw = (synthRms / bLo.rms) * bLo.monoScale * 0.98;
      const norm = nRaw < 0.01 ? 0.01 : nRaw > 2.4 ? 2.4 : nRaw;
      this.desiredIdx[slotBase] = lo;
      this.desiredGain[slotBase] = wLo * covLo * loadWeight * norm;
      this.desiredRate[slotBase] = rLo < MIN_PITCH_RATIO ? MIN_PITCH_RATIO : rLo > MAX_PITCH_RATIO ? MAX_PITCH_RATIO : rLo;
    }
    if (wHi * covHi > 1e-4) {
      const nRaw = (synthRms / bHi.rms) * bHi.monoScale * 0.98;
      const norm = nRaw < 0.01 ? 0.01 : nRaw > 2.4 ? 2.4 : nRaw;
      this.desiredIdx[slotBase + 1] = hi;
      this.desiredGain[slotBase + 1] = wHi * covHi * loadWeight * norm;
      this.desiredRate[slotBase + 1] = rHi < MIN_PITCH_RATIO ? MIN_PITCH_RATIO : rHi > MAX_PITCH_RATIO ? MAX_PITCH_RATIO : rHi;
    }
    this.state[3] = totalCov;
  }

  private reconcilePair(bands: readonly IndexedBand[], slotBase: number): void {
    const smp = this.samples;
    if (!smp) return;
    const blend = this.state[0]!;
    const d0 = this.desiredIdx[slotBase]!;
    const d1 = this.desiredIdx[slotBase + 1]!;

    for (let k = 0; k < 2; k++) {
      const sl = slotBase + k;
      const curIdx = this.slotBandIdx[sl]!;
      const handle = this.slotHandle[sl]!;
      if (handle >= 64 && !smp.isPlaying(handle)) {
        this.slotHandle[sl] = -1; this.slotBandIdx[sl] = -1; continue;
      }
      if (curIdx !== -1 && curIdx !== d0 && curIdx !== d1) {
        if (handle >= 64) smp.stopVoice(handle, false);
        this.slotHandle[sl] = -1; this.slotBandIdx[sl] = -1;
      }
    }

    for (let dk = 0; dk < 2; dk++) {
      const bIdx = this.desiredIdx[slotBase + dk]!;
      if (bIdx < 0 || bIdx >= bands.length) continue;
      const g = this.desiredGain[slotBase + dk]! * blend;
      const rate = this.desiredRate[slotBase + dk]!;

      let matchedSlot = -1;
      if (this.slotBandIdx[slotBase] === bIdx) matchedSlot = slotBase;
      else if (this.slotBandIdx[slotBase + 1] === bIdx) matchedSlot = slotBase + 1;

      if (matchedSlot !== -1) {
        const h = this.slotHandle[matchedSlot]!;
        if (g <= 1e-4) {
          smp.stopVoice(h, false);
          this.slotHandle[matchedSlot] = -1; this.slotBandIdx[matchedSlot] = -1;
        } else {
          this.state[4] = g;
          this.state[5] = rate;
          smp.setVoiceParamsFrom(h, this.state, 4);
        }
      } else if (g > 1e-4) {
        const freeSlot = this.slotHandle[slotBase] === -1 ? slotBase : this.slotHandle[slotBase + 1] === -1 ? slotBase + 1 : -1;
        if (freeSlot !== -1) {
          const opt = this.playOpts[freeSlot]!;
          opt.gain = g; opt.rate = rate; opt.pan = 0;
          const h = smp.play(bands[bIdx]!.id, opt as PlaySampleOptions);
          if (h >= 64) { this.slotHandle[freeSlot] = h; this.slotBandIdx[freeSlot] = bIdx; }
        }
      }
    }
  }

  /** Zero-allocation per-block sample band update + load-matched anti-imaging filter on buses.engine. */
  update(
    buses: BusBuffers,
    recipe: EngineRecipe,
    rigState: Float64Array,
    rpmIdx: number,
    loadIdx: number,
    rmsIdx: number,
    count: number,
  ): void {
    if (!this.samples) { this.state[1] = 1; return; }
    if (this.samples.getDecodedBytes() !== this.lastDecodedBytes) this.syncBands();

    const hasOn = this.onBands.length > 0;
    const hasOff = this.offBands.length > 0;
    const load = rigState[loadIdx]!;
    let targetBlend = 0;

    if (hasOn || hasOff) {
      let onWeight = 0, offWeight = 0;
      if (hasOn && hasOff) {
        onWeight = Math.sin(load * Math.PI * 0.5);
        offWeight = Math.cos(load * Math.PI * 0.5);
      } else if (hasOn) {
        onWeight = 0.20 + 0.80 * load;
      } else {
        offWeight = 0.25 + 0.75 * (1 - load);
      }

      this.state[2] = onWeight;
      this.fillBracket(this.onBands, 0, rigState, rpmIdx, rmsIdx);
      const covOn = this.state[3]!;

      this.state[2] = offWeight;
      this.fillBracket(this.offBands, 2, rigState, rpmIdx, rmsIdx);
      const covOff = this.state[3]!;

      const effCov = hasOn && hasOff
        ? Math.min(1, Math.sqrt(onWeight * onWeight * covOn * covOn + offWeight * offWeight * covOff * covOff))
        : hasOn ? covOn * onWeight : covOff * offWeight;
      targetBlend = MAX_SAMPLE_BLEND * effCov;
    }

    const blockAlpha = 1 - Math.pow(1 - this.blendCoeff, count);
    const blend = flushDenormal(this.state[0]! + (targetBlend - this.state[0]!) * blockAlpha);
    this.state[0] = blend;
    this.state[1] = Math.sqrt(Math.max(0.24, 1 - blend * blend));

    if (blend > 1e-4 || targetBlend > 1e-4) {
      const lpHz = recipe.offLpHz * 1.4 + (Math.min(4600, recipe.wotLpHz) - recipe.offLpHz * 1.4) * load;
      this.lpScratch[0] = lpHz < 360 ? 360 : lpHz > 4600 ? 4600 : lpHz;
      this.lpScratch[1] = 0.7071;
      this.sampleLpL.setTargetFrom(this.lpScratch, 0, false);
      this.sampleLpR.setTargetFrom(this.lpScratch, 0, false);
      this.sampleLpL.processBlock(buses.engine.left, count);
      this.sampleLpR.processBlock(buses.engine.right, count);
    }

    if (hasOn) this.reconcilePair(this.onBands, 0);
    if (hasOff) this.reconcilePair(this.offBands, 2);
  }
}
