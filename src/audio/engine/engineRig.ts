/** 20-car physical engine synthesiser (ICE / Hybrid / EV) with seamless multi-RPM SamplePlayer blending. */

import { DelayLine, flushDenormal, isSubnormalNumber, OversampledSaturator, SmoothedBiquad } from '../dsp/primitives';
import type { SamplePlayer } from '../samples/player';
import type { AudioEvent, AudioFrame, BusBuffers, SoundModule } from '../types';
import type { CarId } from '../../car/catalog/types';
import { getEngineRecipe, type EngineRecipe } from './recipes';
import { EngineSampleLayer } from './sampleLayer';

const TWO_PI = Math.PI * 2;

const ST_RPM = 0, ST_LOAD = 1, ST_BRAKE = 2, ST_SPEED = 3, ST_CRANK_PHASE = 4, ST_LAST_SLOT = 5;
const ST_LOPE = 6, ST_B0_RISE = 7, ST_B0_DECAY = 8, ST_B1_RISE = 9, ST_B1_DECAY = 10;
const ST_P0_LP = 11, ST_P1_LP = 12, ST_BOOST = 13, ST_BOV_ENV = 14, ST_BOV_PHASE = 15;
const ST_OVERRUN_ENV = 16, ST_POP_ENV = 17, ST_POP_PHASE = 18, ST_POP_FREQ = 19;
const ST_CLACK_ENV = 20, ST_CLACK_PHASE = 21, ST_CUT_SAMPLES = 22, ST_BANG_PENDING = 23;
const ST_TURBO_PHASE = 24, ST_SC_PHASE = 25, ST_GEAR_PHASE = 26, ST_HYB_PHASE = 27, ST_INV_PHASE = 28;
const ST_EV_P0 = 29, ST_EV_P1 = 30, ST_EV_P2 = 31, ST_EV_P3 = 32;
const ST_SYNTH_RMS = 33, ST_WAS_LOADED = 34, ST_START_ENV = 35, ST_START_PHASE = 36;
const ST_LIM_PHASE = 37, ST_GAS_LP = 38, ST_GAS_HP = 39, ST_BOV_LP = 40, ST_HOLLOW_P = 41;
const ST_THUMP_ENV = 42, ST_THUMP_PHASE = 43, ST_AUX_LP = 44, ST_EV_AIR_LP = 45;
const ST_T_RPM = 46, ST_T_LOAD = 47, ST_T_BRAKE = 48, ST_T_SPEED = 49, ST_REDLINE = 50;
const ST_CUT_ENV = 51;
const ST_COUNT = 52;

/**
 * Unified 20-car physical engine rig implementing SoundModule for SoundGraph.
 * Uses firing-synced exhaust gas jet modulation + dual header waveguides + 2x-oversampled
 * asymmetric saturation + 4 fixed exhaust formants + 2 RPM-tracked resonators + multi-RPM sample blending.
 * Zero steady-state heap allocations per render quantum or dynamic setFrame call.
 */
export class EngineRig implements SoundModule {
  private readonly sampleRate: number;
  private readonly invSr: number;
  private readonly samples?: SamplePlayer;
  private readonly sampleLayer: EngineSampleLayer;
  private readonly st = new Float64Array(ST_COUNT);
  private readonly scratch = new Float64Array(3);
  private rngState = 0x5a7f13c9 | 1;
  private frameReady = false;
  private limiterFlag = false;
  private backfireIdx = 0;
  private backfireCool = 0;
  private readonly fxOpts = { bus: 'engine' as const, gain: 0.16, rate: 1, pan: 0, loop: false, priority: 35 };

  private carId: CarId = 'gt3';
  private recipe: EngineRecipe = getEngineRecipe('gt3');
  private intakeHowl = 0;

  private readonly pipe0: DelayLine;
  private readonly pipe1: DelayLine;
  private readonly saturator = new OversampledSaturator(2.8, 0.22);

  private readonly formant0: SmoothedBiquad;
  private readonly formant1: SmoothedBiquad;
  private readonly formant2: SmoothedBiquad;
  private readonly formant3: SmoothedBiquad;
  private readonly intakeRes: SmoothedBiquad;
  private readonly headerRes: SmoothedBiquad;
  private readonly loadLp: SmoothedBiquad;
  private readonly dcHp: SmoothedBiquad;
  private readonly hollowBp: SmoothedBiquad;
  private readonly turboBp: SmoothedBiquad;
  private readonly scBp: SmoothedBiquad;
  private readonly bovBp: SmoothedBiquad;

  private readonly evHpL: SmoothedBiquad;
  private readonly evHpR: SmoothedBiquad;
  private readonly evF0L: SmoothedBiquad;
  private readonly evF0R: SmoothedBiquad;
  private readonly evF1L: SmoothedBiquad;
  private readonly evF1R: SmoothedBiquad;
  private readonly evLpL: SmoothedBiquad;
  private readonly evLpR: SmoothedBiquad;

  private bufSize = 0;
  private coreBuf!: Float32Array;
  private intakeBuf!: Float32Array;
  private headerBuf!: Float32Array;
  private hollowBuf!: Float32Array;
  private bankDiffBuf!: Float32Array;
  private auxL!: Float32Array;
  private auxR!: Float32Array;
  private turboNoiseBuf!: Float32Array;
  private scNoiseBuf!: Float32Array;
  private bovBuf!: Float32Array;
  private cutEnvBuf!: Float32Array;
  private dynGainBuf!: Float32Array;

  private readonly rmsCoeff: number;
  private readonly cutAlpha: number;

  constructor(sampleRate = 48_000, samples?: SamplePlayer, initialBlockSize = 128) {
    this.sampleRate = sampleRate;
    this.invSr = 1 / sampleRate;
    this.samples = samples;
    this.sampleLayer = new EngineSampleLayer(sampleRate, samples);

    this.pipe0 = new DelayLine(Math.ceil(sampleRate / 35));
    this.pipe1 = new DelayLine(Math.ceil(sampleRate / 35));

    this.formant0 = new SmoothedBiquad('peaking', sampleRate, 92, 1.5, 5.5, 0.02);
    this.formant1 = new SmoothedBiquad('peaking', sampleRate, 310, 1.7, 5, 0.02);
    this.formant2 = new SmoothedBiquad('peaking', sampleRate, 780, 1.9, 6, 0.02);
    this.formant3 = new SmoothedBiquad('peaking', sampleRate, 2150, 1.6, 3.8, 0.02);
    this.intakeRes = new SmoothedBiquad('bandpass', sampleRate, 450, 1.7, 0, 0.015);
    this.headerRes = new SmoothedBiquad('bandpass', sampleRate, 400, 2.0, 0, 0.015);
    this.loadLp = new SmoothedBiquad('lowpass', sampleRate, 3200, 0.72, 0, 0.018);
    this.dcHp = new SmoothedBiquad('highpass', sampleRate, 20, 0.7071, 0, 0.02);
    this.hollowBp = new SmoothedBiquad('bandpass', sampleRate, 260, 2.0, 0, 0.02);
    this.turboBp = new SmoothedBiquad('bandpass', sampleRate, 4200, 4.2, 0, 0.018);
    this.scBp = new SmoothedBiquad('bandpass', sampleRate, 1680, 9.0, 0, 0.012);
    this.bovBp = new SmoothedBiquad('bandpass', sampleRate, 1450, 2.2, 0, 0.018);

    this.evHpL = new SmoothedBiquad('highpass', sampleRate, 140, 0.7071, 0, 0.02);
    this.evHpR = new SmoothedBiquad('highpass', sampleRate, 140, 0.7071, 0, 0.02);
    this.evF0L = new SmoothedBiquad('peaking', sampleRate, 220, 1.6, 5, 0.02);
    this.evF0R = new SmoothedBiquad('peaking', sampleRate, 220, 1.6, 5, 0.02);
    this.evF1L = new SmoothedBiquad('peaking', sampleRate, 500, 1.8, 5, 0.02);
    this.evF1R = new SmoothedBiquad('peaking', sampleRate, 500, 1.8, 5, 0.02);
    this.evLpL = new SmoothedBiquad('lowpass', sampleRate, 3400, 0.72, 0, 0.02);
    this.evLpR = new SmoothedBiquad('lowpass', sampleRate, 3400, 0.72, 0, 0.02);

    this.rmsCoeff = 1 - Math.exp(-1 / (0.08 * sampleRate));
    this.cutAlpha = 1 - Math.exp(-3 / (0.003 * sampleRate));
    this.ensureCapacity(initialBlockSize);
    this.setCar('gt3');
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufSize) return;
    this.bufSize = n;
    this.coreBuf = new Float32Array(n);
    this.intakeBuf = new Float32Array(n);
    this.headerBuf = new Float32Array(n);
    this.hollowBuf = new Float32Array(n);
    this.bankDiffBuf = new Float32Array(n);
    this.auxL = new Float32Array(n);
    this.auxR = new Float32Array(n);
    this.turboNoiseBuf = new Float32Array(n);
    this.scNoiseBuf = new Float32Array(n);
    this.bovBuf = new Float32Array(n);
    this.cutEnvBuf = new Float32Array(n);
    this.dynGainBuf = new Float32Array(n);
  }

  setCar(id: CarId): void {
    this.sampleLayer.setCar(id);
    this.carId = id;
    this.recipe = getEngineRecipe(id);
    this.frameReady = false;

    const r = this.recipe;
    this.intakeHowl = r.intakeHowl ?? 0;
    this.st.fill(0);
    this.st[ST_RPM] = r.idleRpm;
    this.st[ST_T_RPM] = r.idleRpm;
    this.st[ST_REDLINE] = r.redlineRpm;
    this.st[ST_SYNTH_RMS] = 0.04;
    this.st[ST_CUT_ENV] = 1.0;
    this.pipe0.reset();
    this.pipe1.reset();
    this.saturator.setParams(r.satDriveOff, r.satAsym);
    this.saturator.reset();

    this.formant0.snap(r.formants[0].freqHz, r.formants[0].q, r.formants[0].gainDb);
    this.formant1.snap(r.formants[1].freqHz, r.formants[1].q, r.formants[1].gainDb);
    this.formant2.snap(r.formants[2].freqHz, r.formants[2].q, r.formants[2].gainDb);
    this.formant3.snap(r.formants[3].freqHz, r.formants[3].q, r.formants[3].gainDb);
    this.formant0.reset(); this.formant1.reset(); this.formant2.reset(); this.formant3.reset();

    this.intakeRes.snap(r.intakeBaseHz + r.idleRpm * r.intakeSlopePerRpm, r.intakeQ, 0);
    this.headerRes.snap(Math.max(80, (r.idleRpm / 60) * Math.max(1, r.cylinders * 0.5) * r.headerFireMult), r.headerQ, 0);
    this.loadLp.snap(r.offLpHz, 0.72, 0);
    this.dcHp.snap(20, 0.7071, 0);
    this.hollowBp.snap(240, 2.0, 0);
    this.intakeRes.reset(); this.headerRes.reset(); this.loadLp.reset(); this.dcHp.reset(); this.hollowBp.reset();

    if (r.turbo) {
      this.turboBp.snap(r.turbo.minHz, 4.2, 0); this.turboBp.reset();
      const bHz = r.turbo.bovKind === 'flutter' ? 920 : r.turbo.bovKind === 'whoosh' ? 2100 : r.turbo.bovKind === 'antilag' ? 2600 : 1600;
      const bQ = r.turbo.bovKind === 'flutter' ? 3.2 : r.turbo.bovKind === 'whoosh' ? 1.4 : 2.2;
      this.bovBp.snap(bHz, bQ, 0); this.bovBp.reset();
    }
    if (r.supercharger) { this.scBp.snap(Math.max(250, r.idleRpm * r.supercharger.orderPerRpm), r.supercharger.q, 0); this.scBp.reset(); }
    if (r.ev) {
      this.evHpL.snap(r.ev.highpassHz, 0.7071, 0); this.evHpR.snap(r.ev.highpassHz, 0.7071, 0);
      this.evF0L.snap(r.ev.formants[0].freqHz, r.ev.formants[0].q, r.ev.formants[0].gainDb);
      this.evF0R.snap(r.ev.formants[0].freqHz, r.ev.formants[0].q, r.ev.formants[0].gainDb);
      this.evF1L.snap(r.ev.formants[1].freqHz, r.ev.formants[1].q, r.ev.formants[1].gainDb);
      this.evF1R.snap(r.ev.formants[1].freqHz, r.ev.formants[1].q, r.ev.formants[1].gainDb);
      this.evLpL.snap(r.ev.lowpassHz, 0.72, 0); this.evLpR.snap(r.ev.lowpassHz, 0.72, 0);
      this.evHpL.reset(); this.evHpR.reset(); this.evF0L.reset(); this.evF0R.reset();
      this.evF1L.reset(); this.evF1R.reset(); this.evLpL.reset(); this.evLpR.reset();
    }
  }

  getCar(): CarId { return this.carId; }

  /** Snapshot incoming engine frame scalars once per SoundGraph.setFrame() so steady render() avoids getter boxing. */
  setFrame(frame: AudioFrame): void {
    const r = this.recipe;
    const s = this.st;
    const raw = (frame as AudioFrame & { readonly _fData?: Float64Array })._fData;
    const fe = frame.engine;
    this.limiterFlag = fe.limiter;
    if (raw) {
      this.frameReady = true;
      const rl = raw[6]!;
      s[ST_REDLINE] = rl > 1000 ? rl : r.redlineRpm;
      s[ST_T_RPM] = raw[1]!;
      s[ST_T_LOAD] = raw[2]!;
      s[ST_T_BRAKE] = raw[3]!;
      s[ST_T_SPEED] = raw[4]!;
      if (r.powertrain === 'ev' && raw[1]! < 10 && raw[4]! > 0.1) {
        const gRaw = Math.round(raw[5]!) - 1;
        const gIdx = gRaw < 0 ? 0 : gRaw >= r.gears.length ? r.gears.length - 1 : gRaw;
        const calc = (raw[4]! / (TWO_PI * r.wheelRadius)) * r.finalDrive * (r.gears[gIdx] ?? 1) * 60;
        const redline = s[ST_REDLINE]!;
        s[ST_T_RPM] = calc < redline ? calc : redline;
      }
      return;
    }

    this.frameReady = true;
    const rl = fe.redline;
    s[ST_REDLINE] = rl - rl === 0 && rl > 1000 ? rl : r.redlineRpm;
    const ld = fe.load;
    s[ST_T_LOAD] = ld - ld === 0 ? (ld < 0 ? 0 : ld > 1 ? 1 : ld) : 0;
    const rawRpm = fe.rpm;
    let targetRpm = rawRpm - rawRpm === 0 && rawRpm > 0 ? rawRpm : 0;
    const brk = fe.brake;
    s[ST_T_BRAKE] = brk - brk === 0 ? (brk < 0 ? 0 : brk > 1 ? 1 : brk) : 0;
    const spd = fe.speed;
    const targetSpeed = spd - spd === 0 && spd > 0 ? spd : 0;
    s[ST_T_SPEED] = targetSpeed;
    if (r.powertrain === 'ev' && targetRpm < 10 && targetSpeed > 0.1) {
      const gRaw = Math.round(fe.gear) - 1;
      const gIdx = gRaw < 0 ? 0 : gRaw >= r.gears.length ? r.gears.length - 1 : gRaw;
      const calc = (targetSpeed / (TWO_PI * r.wheelRadius)) * r.finalDrive * (r.gears[gIdx] ?? 1) * 60;
      const redline = s[ST_REDLINE]!;
      targetRpm = calc < redline ? calc : redline;
    }
    s[ST_T_RPM] = targetRpm;
  }

  handleEvent(event: AudioEvent): void {
    const r = this.recipe;
    const s = this.st;
    if (event.type === 'shift') {
      if (r.powertrain === 'ev') {
        if (r.ev?.shiftThump) { s[ST_THUMP_ENV] = 1.0; s[ST_THUMP_PHASE] = 0; }
        return;
      }
      if (event.direction === 'up') {
        s[ST_CUT_SAMPLES] = Math.round(r.shiftCutMs * 0.001 * this.sampleRate);
        s[ST_BANG_PENDING] = r.shiftBark * (0.40 + 0.60 * s[ST_LOAD]!);
        s[ST_CLACK_ENV] = Math.max(s[ST_CLACK_ENV]!, r.shiftClack);
        s[ST_CLACK_PHASE] = 0;
        if (r.turbo && s[ST_BOOST]! > 0.20) {
          s[ST_BOV_ENV] = Math.max(s[ST_BOV_ENV]!, r.turbo.bovGain * s[ST_BOOST]!);
          s[ST_BOV_PHASE] = 0;
        }
        if (this.samples && this.sampleLayer.hasShiftDctSample && r.shiftBark > 0.55 && s[ST_LOAD]! > 0.45) {
          const rate = 0.85 + (s[ST_RPM]! / r.redlineRpm) * 0.3;
          this.samples.play('shift_dct', {
            bus: 'engine', gain: 0.11 * r.shiftBark,
            rate: rate < 0.75 ? 0.75 : rate > 1.3 ? 1.3 : rate, priority: 40,
          });
        }
      } else {
        s[ST_CLACK_ENV] = Math.max(s[ST_CLACK_ENV]!, r.shiftClack * 0.80);
        s[ST_CLACK_PHASE] = 0;
        s[ST_OVERRUN_ENV] = Math.max(s[ST_OVERRUN_ENV]!, 0.90 * r.overrunGain);
        if (r.turbo && r.turbo.bovKind === 'antilag') {
          s[ST_BOV_ENV] = Math.max(s[ST_BOV_ENV]!, r.turbo.bovGain * 0.95);
          s[ST_BOV_PHASE] = 0;
        }
      }
    } else if (event.type === 'ui' && event.cue === 'carStart') {
      s[ST_START_ENV] = 1.0;
      s[ST_START_PHASE] = 0;
      if (this.samples && this.sampleLayer.hasStartV8Sample && r.cylinders === 8) {
        this.samples.play('start_v8', { bus: 'engine', gain: 0.20, rate: 1, priority: 60 });
      }
    }
  }

  hasSubnormalState(): boolean {
    const s = this.st;
    for (let i = 0; i < ST_COUNT; i++) if (isSubnormalNumber(s[i]!)) return true;
    return (
      this.sampleLayer.hasSubnormalState() ||
      this.formant0.hasSubnormalState() || this.formant1.hasSubnormalState() ||
      this.formant2.hasSubnormalState() || this.formant3.hasSubnormalState() ||
      this.intakeRes.hasSubnormalState() || this.headerRes.hasSubnormalState() ||
      this.loadLp.hasSubnormalState() || this.dcHp.hasSubnormalState() ||
      this.hollowBp.hasSubnormalState() || this.turboBp.hasSubnormalState() ||
      this.scBp.hasSubnormalState() || this.bovBp.hasSubnormalState() ||
      this.evHpL.hasSubnormalState() || this.evHpR.hasSubnormalState() ||
      this.evF0L.hasSubnormalState() || this.evF0R.hasSubnormalState() ||
      this.evF1L.hasSubnormalState() || this.evF1R.hasSubnormalState() ||
      this.evLpL.hasSubnormalState() || this.evLpR.hasSubnormalState()
    );
  }

  render(buses: BusBuffers, frame: AudioFrame, count: number): void {
    this.ensureCapacity(count);
    if (!this.frameReady) this.setFrame(frame);
    this.sampleLayer.update(buses, this.recipe, this.st, ST_RPM, ST_LOAD, ST_SYNTH_RMS, count);
    if (this.recipe.powertrain === 'ev') this.renderEv(buses, count);
    else this.renderIce(buses, count);
  }

  private triggerBackfireSample(): void {
    if (!this.samples || this.backfireCool > 0) return;
    const sl = this.sampleLayer;
    if (!sl.hasBackfire1 && !sl.hasBackfire2 && !sl.hasBackfire3) return;
    const pick = this.backfireIdx++ % 3;
    const id =
      pick === 0 && sl.hasBackfire1 ? 'backfire_1'
      : pick === 1 && sl.hasBackfire2 ? 'backfire_2'
      : sl.hasBackfire3 ? 'backfire_3'
      : sl.hasBackfire1 ? 'backfire_1' : 'backfire_2';
    this.samples.play(id, this.fxOpts);
    this.backfireCool = Math.round(0.14 * this.sampleRate);
  }

  private renderIce(buses: BusBuffers, count: number): void {
    const r = this.recipe, s = this.st, scBuf = this.scratch;
    const sr = this.sampleRate, invSr = this.invSr;
    const targetRpm = s[ST_T_RPM]!, targetLoad = s[ST_T_LOAD]!, targetSpeed = s[ST_T_SPEED]!;
    const redline = s[ST_REDLINE]!, synthComp = this.sampleLayer.synthComp, limiter = this.limiterFlag;

    // Lift-off overrun & BOV/flutter trigger
    if (targetLoad > 0.45) s[ST_WAS_LOADED] = 1;
    if (s[ST_WAS_LOADED]! > 0.5 && targetLoad < 0.14 && s[ST_RPM]! > r.idleRpm + 1100) {
      s[ST_WAS_LOADED] = 0;
      if (r.overrunGain > s[ST_OVERRUN_ENV]!) s[ST_OVERRUN_ENV] = r.overrunGain;
      if (r.turbo && s[ST_BOOST]! > 0.25) {
        const bv = r.turbo.bovGain * s[ST_BOOST]!;
        if (bv > s[ST_BOV_ENV]!) s[ST_BOV_ENV] = bv;
        s[ST_BOV_PHASE] = 0;
      }
    } else if (targetLoad < 0.10) {
      s[ST_WAS_LOADED] = 0;
    }

    const rpmAlpha = 1 - Math.exp(-(24 * r.revSlew) * invSr);
    const loadAtk = 1 - Math.exp(-55 * invSr), loadRel = 1 - Math.exp(-22 * invSr);
    const spdAlpha = 1 - Math.exp(-25 * invSr);
    const cyl = r.cylinders, bankPat = r.bankPattern, cylGains = r.cylGains;
    const h0 = r.harmonics[0], h1 = r.harmonics[1], h2 = r.harmonics[2];
    const h3 = r.harmonics[3], h4 = r.harmonics[4], h5 = r.harmonics[5];
    const grit = r.exhaustGrit, hMix = r.harmonicMix;

    const p0Buf = this.pipe0.buf, p0Mask = this.pipe0.mask; let p0W = this.pipe0.writeIdx;
    const p1Buf = this.pipe1.buf, p1Mask = this.pipe1.mask; let p1W = this.pipe1.writeIdx;
    const d0Raw = sr / (2 * r.pipeHz[0]), d0 = d0Raw < 8 ? 8 : d0Raw > p0Mask - 2 ? p0Mask - 2 : d0Raw;
    const d0Int = Math.floor(d0), d0Frac = d0 - d0Int;
    const d1Raw = sr / (2 * r.pipeHz[1]), d1 = d1Raw < 8 ? 8 : d1Raw > p1Mask - 2 ? p1Mask - 2 : d1Raw;
    const d1Int = Math.floor(d1), d1Frac = d1 - d1Int;
    const pipeFb = -r.pipeFeedback;
    const pipeLpAlpha = 1 - Math.exp((-TWO_PI * r.pipeLpHz) * invSr);

    const curLoad = s[ST_LOAD]!, curRpm = s[ST_RPM]!;
    const rn0 = (curRpm - r.idleRpm) / Math.max(500, r.redlineRpm - r.idleRpm);
    const rpmNorm = rn0 < 0 ? 0 : rn0 > 1 ? 1 : rn0;
    const fHz0 = (curRpm / 60) * (cyl * 0.5);
    const fireHz = fHz0 > 20 ? fHz0 : 20;

    scBuf[0] = r.satDriveOff + (r.satDriveOn - r.satDriveOff) * curLoad; scBuf[1] = r.satAsym;
    this.saturator.setParamsFrom(scBuf, 0);

    const inHz = r.intakeBaseHz + curRpm * r.intakeSlopePerRpm;
    scBuf[0] = inHz < 90 ? 90 : inHz > 4800 ? 4800 : inHz; scBuf[1] = r.intakeQ;
    this.intakeRes.setTargetFrom(scBuf, 0, false);
    const hdHz = fireHz * r.headerFireMult;
    scBuf[0] = hdHz < 80 ? 80 : hdHz > 5600 ? 5600 : hdHz; scBuf[1] = r.headerQ;
    this.headerRes.setTargetFrom(scBuf, 0, false);
    const wotCut = r.wotLpHz * (0.46 + 0.54 * rpmNorm);
    const offCut = r.offLpHz * (0.65 + 0.35 * rpmNorm);
    scBuf[0] = offCut + (wotCut - offCut) * Math.pow(curLoad, 0.85); scBuf[1] = 0.72;
    this.loadLp.setTargetFrom(scBuf, 0, false);
    const hlHz = fireHz * 0.95;
    scBuf[0] = hlHz < 70 ? 70 : hlHz > 950 ? 950 : hlHz; scBuf[1] = 2.0;
    this.hollowBp.setTargetFrom(scBuf, 0, false);

    const turbo = r.turbo, sc = r.supercharger, gear = r.gearWhine, hyb = r.hybridMotor;
    if (turbo) {
      const tb = s[ST_BOOST]! * 0.75 + rpmNorm * 0.35;
      scBuf[0] = turbo.minHz + (turbo.maxHz - turbo.minHz) * (tb < 0 ? 0 : tb > 1 ? 1 : tb);
      scBuf[1] = 4.2; this.turboBp.setTargetFrom(scBuf, 0, false);
    }
    if (sc) {
      const sHz = curRpm * sc.orderPerRpm;
      scBuf[0] = sHz < 220 ? 220 : sHz > 7500 ? 7500 : sHz;
      scBuf[1] = sc.q; this.scBp.setTargetFrom(scBuf, 0, false);
    }

    const coreBuf = this.coreBuf, bankDiffBuf = this.bankDiffBuf, hollowBuf = this.hollowBuf;
    const auxL = this.auxL, turboNoiseBuf = this.turboNoiseBuf, scNoiseBuf = this.scNoiseBuf, bovBuf = this.bovBuf;
    const cutEnvBuf = this.cutEnvBuf, dynGainBuf = this.dynGainBuf;
    let rng = this.rngState | 1;
    let rpm = s[ST_RPM]!, load = s[ST_LOAD]!, speed = s[ST_SPEED]!;
    let crankPhase = s[ST_CRANK_PHASE]!, lastSlot = Math.floor(s[ST_LAST_SLOT]!), lope = s[ST_LOPE]!;
    let b0Rise = s[ST_B0_RISE]!, b0Decay = s[ST_B0_DECAY]!, b1Rise = s[ST_B1_RISE]!, b1Decay = s[ST_B1_DECAY]!;
    let p0Lp = s[ST_P0_LP]!, p1Lp = s[ST_P1_LP]!, boost = s[ST_BOOST]!;
    let bovEnv = s[ST_BOV_ENV]!, bovPhase = s[ST_BOV_PHASE]!, overrunEnv = s[ST_OVERRUN_ENV]!;
    let popEnv = s[ST_POP_ENV]!, popPhase = s[ST_POP_PHASE]!, popFreq = s[ST_POP_FREQ]!;
    let clackEnv = s[ST_CLACK_ENV]!, clackPhase = s[ST_CLACK_PHASE]!;
    let cutSamples = s[ST_CUT_SAMPLES]!, bangPending = s[ST_BANG_PENDING]!;
    let turboPhase = s[ST_TURBO_PHASE]!, scPhase = s[ST_SC_PHASE]!, gearPhase = s[ST_GEAR_PHASE]!, hybPhase = s[ST_HYB_PHASE]!;
    let startEnv = s[ST_START_ENV]!, startPhase = s[ST_START_PHASE]!;
    let cutEnv = s[ST_CUT_ENV]!, limPhase = s[ST_LIM_PHASE]!;
    let gasLp = s[ST_GAS_LP]!, gasHp = s[ST_GAS_HP]!, bovLp = s[ST_BOV_LP]!, hollowP = s[ST_HOLLOW_P]!, auxLp = s[ST_AUX_LP]!;

    const boostUp = turbo ? 1 - Math.exp(-1 / (turbo.spoolUpSec * sr)) : 0;
    const boostDown = turbo ? 1 - Math.exp(-1 / (turbo.spoolDownSec * sr)) : 0;
    const pulseRiseAlpha = 1 - Math.exp(-1 / (0.00038 * sr));
    const overrunDecay = Math.exp(-1 / (1.05 * sr));
    const bovDecay = Math.exp(-1 / ((turbo?.bovKind === 'flutter' ? 0.42 : 0.28) * sr));
    const clackDecay = Math.exp(-1 / (0.024 * sr)), popDecay = Math.exp(-1 / (0.017 * sr)), startDecay = Math.exp(-1 / (0.55 * sr));
    const cutAlpha = this.cutAlpha;
    const limHz = r.revSlew > 1.5 ? 21 : r.revSlew > 1.15 ? 19 : 17;
    const offLoadMakeup = r.offLoadMakeup, idleMakeup = r.idleMakeup, masterGain = r.masterGain;
    const idleRpm = r.idleRpm, redlineSpan = Math.max(500, r.redlineRpm - idleRpm);
    const idleLope = r.idleLope, pulseGain = r.pulseGain, pulseDecaySec = r.pulseDecayMs * 0.001;
    const gasNoiseGain = r.gasNoiseGain, bankSpread = r.bankSpread, overrunHollowGain = r.overrunHollowGain;
    const overrunRate = r.overrunRate, overrunGain = r.overrunGain, overrunToneHz = r.overrunToneHz;
    const shiftClack = r.shiftClack, hybRpmDenom = Math.max(800, idleRpm * 1.1);
    const nyq = sr * 0.42;

    for (let i = 0; i < count; i++) {
      rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
      const rawNoise = rng / 2147483648, uNoise = (rawNoise + 1) * 0.5;

      rpm += (targetRpm - rpm) * rpmAlpha;
      load += (targetLoad - load) * (targetLoad > load ? loadAtk : loadRel);
      speed += (targetSpeed - speed) * spdAlpha;

      const rnRaw = (rpm - idleRpm) / redlineSpan;
      const rn = rnRaw < 0 ? 0 : rnRaw > 1 ? 1 : rnRaw;
      const crankHz = rpm > 360 ? rpm / 120 : 3;
      crankPhase += crankHz * (1 + lope) * invSr;
      if (crankPhase >= 1) crankPhase -= Math.floor(crankPhase);

      const slot = Math.floor(crankPhase * cyl) % cyl;
      if (cutSamples > 0) cutSamples--;
      if (this.backfireCool > 0) this.backfireCool--;

      // Time-based rev limiter (17-21 Hz bounce) and ramped combustion gate (~0.18 gain, 3 ms)
      const limOn = limiter || (rpm >= redline - 35 && load > 0.45);
      let hitLim = false;
      if (limOn) {
        limPhase += limHz * invSr;
        if (limPhase >= 1) limPhase -= 1;
        hitLim = limPhase < 0.48;
      } else {
        limPhase = 0;
      }
      const cutTarget = cutSamples > 0 || hitLim ? 0.18 : 1.0;
      cutEnv += (cutTarget - cutEnv) * cutAlpha;
      cutEnvBuf[i] = cutEnv;

      // Smooth per-sample load- and idle-dependent body makeup so idle, cruise & lift-off stay present
      const oneMinusLoad = 1 - load;
      const offW = oneMinusLoad > 0 ? oneMinusLoad : 0;
      const iwRaw = 1 - rn / 0.25;
      const iw = iwRaw < 0 ? 0 : iwRaw > 1 ? 1 : iwRaw;
      const bodyMakeup = 1 + offW * offLoadMakeup + iw * iw * (1 - load * 0.85) * idleMakeup;
      dynGainBuf[i] = masterGain * (0.64 + 0.26 * load + 0.14 * rn) * bodyMakeup;

      if (slot !== lastSlot) {
        lastSlot = slot;
        if (cutSamples <= 0 && !hitLim) {
          const idw = 1 - (rpm - idleRpm) / 1400;
          const idleW = idw < 0 ? 0 : idw > 1 ? 1 : idw;
          // Cycle-to-cycle combustion irregularity (big cam lope at idle, subtle organic roughness at WOT)
          lope = (uNoise - 0.5) * (idleLope * idleW + 0.008);
          const pAmp = cylGains[slot]! * (0.36 + 0.64 * load) * (0.78 + 0.44 * uNoise) * pulseGain;
          if (bankPat[slot] === 0) b0Rise += pAmp; else b1Rise += pAmp;
          if (bangPending > 0.01) {
            b0Rise += bangPending * 1.55; b1Rise += bangPending * 1.35;
            if (bangPending > popEnv) popEnv = bangPending;
            popFreq = overrunToneHz * (0.85 + 0.35 * uNoise); popPhase = 0; bangPending = 0;
          }
        }
      }

      // Asymmetric combustion gas pressure pulse + band-limited turbulent exhaust gas jet
      const decaySec = Math.max(0.00065, pulseDecaySec / (1 + rn * 1.8));
      const pDec = Math.exp(-invSr / decaySec);
      b0Decay += (b0Rise - b0Decay) * pulseRiseAlpha; b0Rise *= pDec; b0Decay *= pDec;
      b1Decay += (b1Rise - b1Decay) * pulseRiseAlpha; b1Rise *= pDec; b1Decay *= pDec;

      // Colored exhaust gas turbulence (band-limited 150..3200 Hz)
      gasLp += (rawNoise - gasLp) * (0.09 + 0.24 * load + 0.14 * rn);
      gasHp += (gasLp - gasHp) * 0.015;
      const bpGas = gasLp - gasHp;

      // Key to realistic engine sound: pulse-amplitude-modulated turbulent exhaust gas jets into dual waveguides!
      const jet0 = b0Decay * (1 + grit * (0.45 + 0.55 * load) * bpGas * 2.1);
      const jet1 = b1Decay * (1 + grit * (0.45 + 0.55 * load) * bpGas * 2.1);

      const i0a = (p0W - 1 - d0Int) & p0Mask, i0b = (i0a - 1) & p0Mask;
      p0Lp += (p0Buf[i0a]! + (p0Buf[i0b]! - p0Buf[i0a]!) * d0Frac - p0Lp) * pipeLpAlpha;
      const b0Out = jet0 + p0Lp * pipeFb; p0Buf[p0W] = b0Out; p0W = (p0W + 1) & p0Mask;

      const i1a = (p1W - 1 - d1Int) & p1Mask, i1b = (i1a - 1) & p1Mask;
      p1Lp += (p1Buf[i1a]! + (p1Buf[i1b]! - p1Buf[i1a]!) * d1Frac - p1Lp) * pipeLpAlpha;
      const b1Out = jet1 + p1Lp * pipeFb; p1Buf[p1W] = b1Out; p1W = (p1W + 1) & p1Mask;

      // Subtle phase-locked crank-order bed (adds chesty fundamental authority without turning into a synth sine)
      const cp = crankPhase * TWO_PI, fireP = cp * cyl, fHz = crankHz * cyl;
      const upperLoad = 0.06 + 0.94 * load;
      const g2 = fHz * 2 < nyq ? h3 * upperLoad : 0;
      const g3 = fHz * 3 < nyq ? h4 * upperLoad * (0.55 + 0.45 * rn) : 0;
      const g4 = fHz * 4 < nyq ? h5 * upperLoad * (0.4 + 0.6 * rn) : 0;
      const subScale = 0.55 + 0.45 * load;

      const harmonicBed =
        h0 * subScale * Math.sin(cp) + h1 * subScale * Math.sin(cp * 3 + 0.3) +
        h2 * (0.45 + 0.55 * load) * Math.sin(fireP) +
        g2 * Math.sin(fireP * 2 + 0.4) + g3 * Math.sin(fireP * 3 + 0.9) + g4 * Math.sin(fireP * 4 + 1.3);

      const gasTex = bpGas * gasNoiseGain * (0.22 + 0.78 * load) * (0.35 + 0.65 * rn) * 1.85;
      coreBuf[i] = (b0Out + b1Out) * 0.62 + harmonicBed * hMix + gasTex;
      bankDiffBuf[i] = (p0Lp - p1Lp) * bankSpread;

      // Hollow off-throttle manifold pumping (modulated gas vacuum + choked firing wave)
      hollowP += (fHz * 0.96) * invSr; if (hollowP >= 1) hollowP -= 1;
      const hWave = Math.sin(hollowP * TWO_PI);
      hollowBuf[i] = (hWave * (0.55 + 0.65 * bpGas) + bpGas * 0.45) * (1 - load) * (0.42 + 0.58 * rn) * overrunHollowGain;

      // Crisp, resonant overrun exhaust crackles/gunshots & mechanical shift clack
      let auxMono = 0;
      if (overrunEnv > 0.01) {
        overrunEnv *= overrunDecay;
        if (load < 0.18 && rpm > idleRpm + 800 && uNoise < overrunRate * invSr) {
          const pNext = overrunEnv * (0.65 + 0.55 * uNoise);
          if (pNext > popEnv) popEnv = pNext;
          popFreq = overrunToneHz * (0.75 + 0.55 * uNoise); popPhase = 0;
          if (pNext > 0.22 && this.backfireCool <= 0) {
            const bg = 0.16 * overrunGain * pNext;
            this.fxOpts.gain = bg < 0.05 ? 0.05 : bg > 0.30 ? 0.30 : bg;
            this.fxOpts.rate = 0.94 + 0.06 * (this.backfireIdx % 3);
            this.triggerBackfireSample();
          }
        }
      }
      if (popEnv > 1e-4) {
        // Dry, sharp exhaust crackle/gunshot: short low-mid thump + crisp filtered detonation snap
        popPhase += popFreq * (0.60 + 0.50 * popEnv) * invSr;
        auxMono += (Math.sin(popPhase * TWO_PI) * 0.34 + bpGas * 1.25) * popEnv * 0.85;
        popEnv *= popDecay;
      }
      if (clackEnv > 1e-4) {
        clackPhase += (980 + 420 * shiftClack) * invSr;
        auxMono += (Math.sin(clackPhase * TWO_PI) * 0.45 + bpGas * 0.75) * clackEnv * 0.34;
        clackEnv *= clackDecay;
      }
      if (startEnv > 1e-4) {
        startPhase += (18 + 65 * (1 - startEnv)) * invSr;
        auxMono += Math.sin(startPhase * TWO_PI) * startEnv * 0.18;
        startEnv *= startDecay;
      }

      if (turbo) {
        const boostTarget = load * (0.25 + 0.75 * Math.pow(rn, 0.72));
        boost += (boostTarget - boost) * (boostTarget > boost ? boostUp : boostDown);
        const bt = boost * 0.75 + rn * 0.35;
        turboPhase += (turbo.minHz + (turbo.maxHz - turbo.minHz) * (bt > 1 ? 1 : bt)) * invSr;
        if (turboPhase >= 1) turboPhase -= 1;
        // Subtle compressor whistle + turbulent intake air rush
        auxMono += Math.sin(turboPhase * TWO_PI) * turbo.gain * boost * (0.28 + 0.72 * load) * 0.28;
        turboNoiseBuf[i] = rawNoise * (turbo.gain * 2.8 * boost + turbo.rushGain * boost * (0.25 + 0.75 * load));

        if (bovEnv > 1e-4) {
          bovLp += (rawNoise - bovLp) * (turbo.bovKind === 'muffled' ? 0.12 : 0.30);
          let bovMod = 1;
          if (turbo.bovKind === 'flutter') {
            bovPhase += 13.5 * invSr; // iconic Koenigsegg One:1 stu-tu-tu compressor surge
            const sn = Math.sin(bovPhase * TWO_PI);
            bovMod = 0.12 + 0.88 * (sn > 0 ? sn * sn : 0);
          } else if (turbo.bovKind === 'wastegate') {
            bovPhase += 21 * invSr;
            bovMod = 0.30 + 0.70 * Math.abs(Math.sin(bovPhase * TWO_PI));
          } else if (turbo.bovKind === 'antilag') {
            bovPhase += 30 * invSr;
            bovMod = 0.45 + 0.55 * Math.sin(bovPhase * TWO_PI);
          }
          bovBuf[i] = bovLp * bovEnv * bovMod * 1.15;
          bovEnv *= bovDecay;
        } else { bovBuf[i] = 0; }
      } else { turboNoiseBuf[i] = 0; bovBuf[i] = 0; }

      if (sc) {
        const scHz = rpm * sc.orderPerRpm;
        scPhase += scHz * invSr; if (scPhase >= 1) scPhase -= 1;
        const scGate = 0.12 + 0.88 * load;
        // Slightly roughened mechanical roots rotor whine + Q=9 resonant blower air
        auxMono += (Math.sin(scPhase * TWO_PI) * (0.88 + 0.24 * bpGas) * sc.gain +
          (scHz * 2 < nyq ? Math.sin(scPhase * TWO_PI * 2 + 0.3) * sc.h2Gain : 0)) * scGate * (0.45 + 0.55 * rn);
        scNoiseBuf[i] = rawNoise * sc.gain * 2.1 * scGate;
      } else { scNoiseBuf[i] = 0; }

      if (gear && speed > 1.0) {
        const gRaw = speed * gear.hzPerMps;
        const gHz = gRaw < 40 ? 40 : gRaw > 2800 ? 2800 : gRaw;
        gearPhase += gHz * invSr; if (gearPhase >= 1) gearPhase -= 1;
        const gSpd = (speed - 2) / 18;
        const gLoad = (0.20 + 0.80 * load) * (gSpd < 0 ? 0 : gSpd > 1 ? 1 : gSpd);
        auxMono += (Math.sin(gearPhase * TWO_PI) * (0.85 + 0.30 * bpGas) * gear.gain +
          (gHz * 2 < 2800 ? Math.sin(gearPhase * TWO_PI * 2 + 0.5) * gear.h2Gain : 0)) * gLoad;
      }

      if (hyb) {
        const hHz = hyb.minHz + (hyb.maxHz - hyb.minHz) * rn;
        hybPhase += hHz * invSr; if (hybPhase >= 1) hybPhase -= 1;
        const rGate = rpm / hybRpmDenom;
        const hybEnv = (0.08 + 0.92 * load) * (1 - hyb.lowRpmBias * 0.45 * rn) * (rGate > 1 ? 1 : rGate);
        auxMono += (Math.sin(hybPhase * TWO_PI) * (0.85 + 0.25 * bpGas) * 0.72 +
          (hHz * 2 < nyq ? Math.sin(hybPhase * TWO_PI * 2 + 0.2) * 0.20 : 0)) * hyb.gain * hybEnv;
      }

      auxLp += (auxMono - auxLp) * 0.45;
      auxL[i] = auxLp;
    }

    this.rngState = rng; this.pipe0.writeIdx = p0W; this.pipe1.writeIdx = p1W;
    s[ST_RPM] = rpm; s[ST_LOAD] = load; s[ST_SPEED] = speed;
    s[ST_CRANK_PHASE] = crankPhase; s[ST_LAST_SLOT] = lastSlot; s[ST_LOPE] = flushDenormal(lope);
    s[ST_B0_RISE] = flushDenormal(b0Rise); s[ST_B0_DECAY] = flushDenormal(b0Decay);
    s[ST_B1_RISE] = flushDenormal(b1Rise); s[ST_B1_DECAY] = flushDenormal(b1Decay);
    s[ST_P0_LP] = flushDenormal(p0Lp); s[ST_P1_LP] = flushDenormal(p1Lp);
    s[ST_BOOST] = flushDenormal(boost); s[ST_BOV_ENV] = flushDenormal(bovEnv); s[ST_BOV_PHASE] = bovPhase;
    s[ST_OVERRUN_ENV] = flushDenormal(overrunEnv); s[ST_POP_ENV] = flushDenormal(popEnv);
    s[ST_POP_PHASE] = popPhase; s[ST_POP_FREQ] = popFreq;
    s[ST_CLACK_ENV] = flushDenormal(clackEnv); s[ST_CLACK_PHASE] = clackPhase;
    s[ST_CUT_SAMPLES] = cutSamples; s[ST_BANG_PENDING] = flushDenormal(bangPending);
    s[ST_TURBO_PHASE] = turboPhase; s[ST_SC_PHASE] = scPhase; s[ST_GEAR_PHASE] = gearPhase; s[ST_HYB_PHASE] = hybPhase;
    s[ST_START_ENV] = flushDenormal(startEnv); s[ST_START_PHASE] = startPhase;
    s[ST_CUT_ENV] = flushDenormal(cutEnv); s[ST_LIM_PHASE] = limPhase;
    s[ST_GAS_LP] = flushDenormal(gasLp); s[ST_GAS_HP] = flushDenormal(gasHp);
    s[ST_BOV_LP] = flushDenormal(bovLp); s[ST_HOLLOW_P] = hollowP; s[ST_AUX_LP] = flushDenormal(auxLp);

    this.saturator.processBlock(coreBuf, count);
    this.formant0.processBlock(coreBuf, count); this.formant1.processBlock(coreBuf, count);
    this.formant2.processBlock(coreBuf, count); this.formant3.processBlock(coreBuf, count);
    this.loadLp.processBlock(coreBuf, count); this.dcHp.processBlock(coreBuf, count);
    this.intakeRes.processBlockTo(coreBuf, this.intakeBuf, count);
    this.headerRes.processBlockTo(coreBuf, this.headerBuf, count);
    this.hollowBp.processBlock(hollowBuf, count);
    if (turbo) { this.turboBp.processBlock(turboNoiseBuf, count); this.bovBp.processBlock(bovBuf, count); }
    if (sc) this.scBp.processBlock(scNoiseBuf, count);

    const engL = buses.engine.left, engR = buses.engine.right;
    const intakeBuf = this.intakeBuf, headerBuf = this.headerBuf;
    const intakeHowl = this.intakeHowl * rpmNorm * rpmNorm;
    const intakeMix = (r.intakeGain + intakeHowl) * (0.04 + 0.96 * load);
    const headerMix = r.headerGain * (0.06 + 0.94 * load) * (0.40 + 0.60 * rpmNorm);

    let sqSum = 0;
    for (let i = 0; i < count; i++) {
      const dg = dynGainBuf[i]!;
      const cg = cutEnvBuf[i]!;
      const body = (coreBuf[i]! * 0.72 + intakeBuf[i]! * intakeMix + headerBuf[i]! * headerMix + hollowBuf[i]!) * dg;
      const aux = (auxL[i]! + turboNoiseBuf[i]! + scNoiseBuf[i]! + bovBuf[i]!) * masterGain * 1.45;
      const diff = bankDiffBuf[i]! * dg * 0.45;
      const ug = body + aux;
      sqSum += ug * ug;
      const l = body * cg + aux + diff * cg;
      const rs = body * cg + aux - diff * cg;
      engL[i] = engL[i]! * cg + l * synthComp;
      engR[i] = engR[i]! * cg + rs * synthComp;
    }

    const blockRms = Math.sqrt(sqSum / Math.max(1, count));
    const rmsAlpha = 1 - Math.pow(1 - this.rmsCoeff, count);
    s[ST_SYNTH_RMS] = flushDenormal(s[ST_SYNTH_RMS]! + (blockRms - s[ST_SYNTH_RMS]!) * rmsAlpha);
  }

  private renderEv(buses: BusBuffers, count: number): void {
    const r = this.recipe, ev = r.ev!, s = this.st, scBuf = this.scratch;
    const invSr = this.invSr, nyq = this.sampleRate * 0.44;
    const targetRpm = s[ST_T_RPM]!, targetLoad = s[ST_T_LOAD]!, targetBrake = s[ST_T_BRAKE]!;
    const targetSpeed = s[ST_T_SPEED]!, synthComp = this.sampleLayer.synthComp;

    const rpmAlpha = 1 - Math.exp(-(24 * r.revSlew) * invSr);
    const loadAlpha = 1 - Math.exp(-35 * invSr), spdAlpha = 1 - Math.exp(-25 * invSr);
    let rng = this.rngState | 1;
    let rpm = s[ST_RPM]!, load = s[ST_LOAD]!, brake = s[ST_BRAKE]!, speed = s[ST_SPEED]!;
    let p0 = s[ST_EV_P0]!, p1 = s[ST_EV_P1]!, p2 = s[ST_EV_P2]!, p3 = s[ST_EV_P3]!;
    let invP = s[ST_INV_PHASE]!, thumpEnv = s[ST_THUMP_ENV]!, thumpP = s[ST_THUMP_PHASE]!, airLp = s[ST_EV_AIR_LP]!;

    const o0 = ev.orders[0], o1 = ev.orders[1], o2 = ev.orders[2], o3 = ev.orders[3];
    const g0 = ev.orderGains[0], g1 = ev.orderGains[1], g2 = ev.orderGains[2], g3 = ev.orderGains[3];
    const d0 = ev.detune[0], d1 = ev.detune[1], d2 = ev.detune[2], d3 = ev.detune[3];
    const l0 = Math.cos((ev.pan[0] + 1) * Math.PI * 0.25), r0 = Math.sin((ev.pan[0] + 1) * Math.PI * 0.25);
    const l1 = Math.cos((ev.pan[1] + 1) * Math.PI * 0.25), r1 = Math.sin((ev.pan[1] + 1) * Math.PI * 0.25);
    const l2 = Math.cos((ev.pan[2] + 1) * Math.PI * 0.25), r2 = Math.sin((ev.pan[2] + 1) * Math.PI * 0.25);
    const l3 = Math.cos((ev.pan[3] + 1) * Math.PI * 0.25), r3 = Math.sin((ev.pan[3] + 1) * Math.PI * 0.25);

    const auxL = this.auxL, auxR = this.auxR;
    const thumpDecay = Math.exp(-1 / (0.055 * this.sampleRate));

    // Smooth LP filter keeps high-speed EV sounds warm and turbine-like, never piercing
    const lpRaw = ev.lowpassHz * (0.58 + 0.42 * load - 0.16 * brake);
    scBuf[0] = lpRaw < 900 ? 900 : lpRaw > 5000 ? 5000 : lpRaw; scBuf[1] = 0.72;
    this.evLpL.setTargetFrom(scBuf, 0, false); this.evLpR.setTargetFrom(scBuf, 0, false);

    for (let i = 0; i < count; i++) {
      rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
      const rawNoise = rng / 2147483648;
      airLp += (rawNoise - airLp) * (0.05 + 0.12 * load);

      rpm += (targetRpm - rpm) * rpmAlpha;
      load += (targetLoad - load) * loadAlpha;
      brake += (targetBrake - brake) * loadAlpha;
      speed += (targetSpeed - speed) * spdAlpha;

      const rnRaw = rpm / Math.max(1000, r.redlineRpm), rn = rnRaw < 0 ? 0 : rnRaw > 1 ? 1 : rnRaw;
      const aeRaw = (rpm - 120) / 700, activeEnv = aeRaw < 0 ? 0 : aeRaw > 1 ? 1 : aeRaw;
      const spRaw = speed / 8, regen = brake * (spRaw < 0 ? 0 : spRaw > 1 ? 1 : spRaw) * ev.regenGain;
      const driveEnergy = (0.28 + 0.72 * load + 0.60 * regen) * activeEnv;

      const spreadScale = ev.kind === 'nevera' ? 1 + 0.85 * load : 1;
      const f0 = Math.min(nyq, Math.max(20, rpm * o0 * (1 + (d0 - 1) * spreadScale)));
      const f1 = Math.min(nyq, Math.max(20, rpm * o1 * (1 + (d1 - 1) * spreadScale)));
      const f2 = Math.min(nyq, Math.max(20, rpm * o2 * (1 + (d2 - 1) * spreadScale)));
      const f3 = Math.min(nyq, Math.max(20, rpm * o3 * (1 + (d3 - 1) * spreadScale)));

      p0 += f0 * invSr; if (p0 >= 1) p0 -= 1; p1 += f1 * invSr; if (p1 >= 1) p1 -= 1;
      p2 += f2 * invSr; if (p2 >= 1) p2 -= 1; p3 += f3 * invSr; if (p3 >= 1) p3 -= 1;

      // Subtle mechanical stator/air modulation removes pure-sine synthetic feel
      const texMod = 1 + airLp * ev.mechAirGain * (1.2 + load);
      const h2Amt = 0.14 + 0.14 * load, h3Amt = 0.05 + 0.08 * load;
      const v0 = (Math.sin(p0 * TWO_PI) + (f0 * 2 < nyq ? h2Amt * Math.sin(p0 * TWO_PI * 2 + 0.2) : 0) + (f0 * 3 < nyq ? h3Amt * Math.sin(p0 * TWO_PI * 3) : 0)) * g0 * texMod;
      const v1 = (Math.sin(p1 * TWO_PI) + (f1 * 2 < nyq ? h2Amt * Math.sin(p1 * TWO_PI * 2 + 0.5) : 0)) * g1 * texMod;
      const v2 = (Math.sin(p2 * TWO_PI) + (f2 * 2 < nyq ? h2Amt * 0.65 * Math.sin(p2 * TWO_PI * 2 + 0.8) : 0)) * g2 * texMod;
      const v3 = (Math.sin(p3 * TWO_PI) + (f3 * 2 < nyq ? h2Amt * 0.65 * Math.sin(p3 * TWO_PI * 2 + 1.1) : 0)) * g3 * texMod;

      // Soft warm tanh drive for lush, grounded electric motor body
      const rawL = (v0 * l0 + v1 * l1 + v2 * l2 + v3 * l3) * driveEnergy;
      const rawR = (v0 * r0 + v1 * r1 + v2 * r2 + v3 * r3) * driveEnergy;
      let sL = Math.tanh(rawL * ev.satDrive) / ev.satDrive;
      let sR = Math.tanh(rawR * ev.satDrive) / ev.satDrive;

      // Mechanical drivetrain turbine air-rush + subtle inverter shimmer
      invP += (ev.inverterHz + 120 * rn) * invSr; if (invP >= 1) invP -= 1;
      const invCarrier = Math.sin(invP * TWO_PI) * (0.6 + 0.4 * Math.sin(p0 * TWO_PI)) * ev.inverterGain * (load + regen) * activeEnv;
      const mechRush = airLp * ev.mechAirGain * (0.35 + 0.65 * rn) * (0.4 + 0.6 * load + 0.5 * regen) * activeEnv;
      sL += invCarrier + mechRush; sR += invCarrier + mechRush * 0.85;

      // Taycan 2-speed rear mechanical gearbox clunk/thump (>140 Hz so zero sub-120 Hz peak)
      if (thumpEnv > 1e-4) {
        thumpP += (155 + 110 * thumpEnv) * invSr;
        const th = (Math.sin(thumpP * TWO_PI) * 0.7 + airLp * 0.6) * thumpEnv * 0.58;
        sL += th; sR += th; thumpEnv *= thumpDecay;
      }
      auxL[i] = sL; auxR[i] = sR;
    }

    this.rngState = rng;
    s[ST_RPM] = rpm; s[ST_LOAD] = load; s[ST_BRAKE] = brake; s[ST_SPEED] = speed;
    s[ST_EV_P0] = p0; s[ST_EV_P1] = p1; s[ST_EV_P2] = p2; s[ST_EV_P3] = p3;
    s[ST_INV_PHASE] = invP; s[ST_THUMP_ENV] = flushDenormal(thumpEnv); s[ST_THUMP_PHASE] = thumpP;
    s[ST_EV_AIR_LP] = flushDenormal(airLp);

    this.evHpL.processBlock(auxL, count); this.evHpR.processBlock(auxR, count);
    this.evF0L.processBlock(auxL, count); this.evF0R.processBlock(auxR, count);
    this.evF1L.processBlock(auxL, count); this.evF1R.processBlock(auxR, count);
    this.evLpL.processBlock(auxL, count); this.evLpR.processBlock(auxR, count);

    const engL = buses.engine.left, engR = buses.engine.right;
    const gain = r.masterGain * 0.88;
    let sqSum = 0;
    for (let i = 0; i < count; i++) {
      const l = auxL[i]! * gain, rs = auxR[i]! * gain;
      const m = 0.5 * (l + rs);
      sqSum += m * m;
      engL[i] = engL[i]! + l * synthComp;
      engR[i] = engR[i]! + rs * synthComp;
    }
    const blockRms = Math.sqrt(sqSum / Math.max(1, count));
    const rmsAlpha = 1 - Math.pow(1 - this.rmsCoeff, count);
    s[ST_SYNTH_RMS] = flushDenormal(s[ST_SYNTH_RMS]! + (blockRms - s[ST_SYNTH_RMS]!) * rmsAlpha);
  }
}
