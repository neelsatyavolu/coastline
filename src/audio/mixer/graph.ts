/** Unified pure-TS 7-bus SoundGraph, block-level SidechainDucker, and 4x FIR TruePeakLimiter. */

import { carById } from '../../car/catalog';
import {
  besselI0,
  clamp01,
  dbToGain,
  finiteOr,
  flushDenormal,
  isSubnormalNumber,
  SmoothedBiquad,
} from '../dsp/primitives';
import { CabinResonator, SpaceReverb } from '../dsp/reverb';
import { ListenerTracker, SpatialProcessor } from '../dsp/spatial';
import { SamplePlayer } from '../samples/player';
import { sampleCarOf } from '../samples/manifest';
import {
  defaultAudioFrame,
  type AudioEvent,
  type AudioFrame,
  type BusId,
  type CameraView,
  type CarId,
  type ConditionsId,
  type ListenerState,
  type PoliceAudioState,
  type SoundModule,
  type TrafficAudioVoice,
  type Vec3,
} from '../types';

const LN10_OVER_20 = Math.LN10 / 20;
const LIMITER_THRESHOLD = dbToGain(-1.5); // ~0.8414
const LIMITER_CEILING = 0.891; // -1.0 dBTP
const COCKPIT_ISO_GAIN = dbToGain(-9);
const PHOTO_FLOOR = dbToGain(-12);
const TP_TAPS = 16;
const TP_RING = 16;
const TP_MASK = TP_RING - 1;
const ZERO_VEC3: Vec3 = new Float64Array(3) as unknown as Vec3;
const ALL_BUSES: readonly BusId[] = ['engine', 'chassis', 'impact', 'world', 'ambience', 'ui', 'radio'];

function buildPhaseTaps(frac: number): Float64Array {
  const taps = new Float64Array(TP_TAPS);
  const half = TP_TAPS / 2;
  const beta = 4.5;
  const denom = besselI0(beta);
  let sum = 0;
  for (let k = 0; k < TP_TAPS; k++) {
    const d = k - (half - 1 + frac);
    const sinc = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
    const norm = d / half;
    const win = Math.abs(norm) >= 1 ? 0 : besselI0(beta * Math.sqrt(1 - norm * norm)) / denom;
    taps[k] = sinc * win;
    sum += taps[k]!;
  }
  for (let k = 0; k < TP_TAPS; k++) taps[k] = taps[k]! / sum;
  return taps;
}

const TP_PHASE_1 = buildPhaseTaps(0.25);
const TP_PHASE_2 = buildPhaseTaps(0.5);
const TP_PHASE_3 = buildPhaseTaps(0.75);

/**
 * Pure-TS lookahead true-peak limiter: 4x polyphase 16-tap Kaiser-sinc FIR peak detector (flat to 19 kHz),
 * aligned 16-sample lookahead window, -1.5 dBFS threshold, instant lookahead gain drop / 60 ms release, ±0.891 clamp.
 */
export class TruePeakLimiter {
  private readonly bufL = new Float32Array(TP_RING);
  private readonly bufR = new Float32Array(TP_RING);
  private readonly peakRing = new Float32Array(TP_RING);
  private readonly gainBox = new Float64Array(1);
  private idx = 0;
  private readonly relCoeff: number;

  constructor(sampleRate: number) {
    this.gainBox[0] = 1;
    this.relCoeff = 1 - Math.exp(-1 / (0.06 * sampleRate));
  }

  reset(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.peakRing.fill(0);
    this.idx = 0;
    this.gainBox[0] = 1;
  }

  processBlock(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, count = inL.length): void {
    const bufL = this.bufL, bufR = this.bufR, peakRing = this.peakRing;
    const rel = this.relCoeff;
    const p1 = TP_PHASE_1, p2 = TP_PHASE_2, p3 = TP_PHASE_3;
    let idx = this.idx;
    const g0 = this.gainBox[0]!;
    let gain = g0 - g0 === 0 ? g0 : 1;

    for (let i = 0; i < count; i++) {
      const rL = inL[i]!, rR = inR[i]!;
      const xL = rL - rL === 0 ? rL : 0;
      const xR = rR - rR === 0 ? rR : 0;
      const delL = bufL[idx]!, delR = bufR[idx]!, oldSlotPeak = peakRing[idx]!;
      bufL[idx] = xL;
      bufR[idx] = xR;

      let lP1 = 0, lP2 = 0, lP3 = 0, rP1 = 0, rP2 = 0, rP3 = 0;
      for (let k = 0; k < TP_TAPS; k++) {
        const ringIdx = (idx + 1 + k) & TP_MASK;
        const lv = bufL[ringIdx]!, rv = bufR[ringIdx]!;
        const c1 = p1[k]!, c2 = p2[k]!, c3 = p3[k]!;
        lP1 += lv * c1; lP2 += lv * c2; lP3 += lv * c3;
        rP1 += rv * c1; rP2 += rv * c2; rP3 += rv * c3;
      }

      const centerIdx = (idx + 8) & TP_MASK;
      const mA = Math.max(Math.max(Math.abs(xL), Math.abs(xR)), Math.max(Math.abs(bufL[centerIdx]!), Math.abs(bufR[centerIdx]!)));
      const mL = Math.max(Math.abs(lP1), Math.max(Math.abs(lP2), Math.abs(lP3)));
      const mR = Math.max(Math.abs(rP1), Math.max(Math.abs(rP2), Math.abs(rP3)));
      const sp = Math.max(mA, Math.max(mL, mR));

      peakRing[idx] = sp;
      idx = (idx + 1) & TP_MASK;

      let winPeak = oldSlotPeak;
      for (let k = 0; k < TP_RING; k++) {
        const pk = peakRing[k]!;
        if (pk > winPeak) winPeak = pk;
      }

      const targetGain = winPeak > LIMITER_THRESHOLD ? LIMITER_THRESHOLD / winPeak : 1;
      if (targetGain < gain) {
        gain = targetGain;
      } else {
        gain += (targetGain - gain) * rel;
      }

      outL[i] = Math.max(-LIMITER_CEILING, Math.min(LIMITER_CEILING, delL * gain));
      outR[i] = Math.max(-LIMITER_CEILING, Math.min(LIMITER_CEILING, delR * gain));
    }
    this.idx = idx;
    this.gainBox[0] = gain;
  }
}

const DUCK_TIMES: readonly (readonly [number, number])[] = [
  [0.002, 0.04], [0.005, 0.05], [0.01, 0.28], [0.01, 0.28], [0.015, 0.6],
  [0.08, 0.5], [0.08, 0.5], [0.03, 0.35], [0.03, 0.35], [0.15, 0.4],
];

/** Pure-TS block-level dB sidechain ducker with flat Float64Array state and zero per-sample calls. */
export class SidechainDucker {
  private readonly env = new Float64Array(10);
  private readonly atk = new Float64Array(10);
  private readonly rel = new Float64Array(10);
  private readonly gains = new Float64Array(3);

  constructor(sampleRate: number) {
    this.gains.fill(1);
    for (let i = 0; i < 10; i++) {
      const [a, r] = DUCK_TIMES[i]!;
      this.atk[i] = a > 0 ? 1 - Math.exp(-3 / (a * sampleRate)) : 1;
      this.rel[i] = r > 0 ? 1 - Math.exp(-3 / (r * sampleRate)) : 1;
    }
  }

  get engineGain(): number { return this.gains[0]!; }
  get ambienceGain(): number { return this.gains[1]!; }
  get radioGain(): number { return this.gains[2]!; }

  reset(): void {
    this.env.fill(0);
    this.gains.fill(1);
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < 10; i++) if (isSubnormalNumber(this.env[i]!)) return true;
    return false;
  }

  processBlock(
    impL: Float32Array, impR: Float32Array, uiL: Float32Array, uiR: Float32Array,
    sirenBuf: Float64Array, sirenIdx: number, speedBuf: Float64Array, speedIdx: number,
    count: number,
    outEng: Float32Array, outAmb: Float32Array, outRad: Float32Array,
  ): void {
    const rawSir = sirenBuf[sirenIdx]!;
    const sir = clamp01(rawSir);
    const rawSpd = speedBuf[speedIdx]!;
    const safeSpd = rawSpd - rawSpd === 0 ? rawSpd : 0;
    const normSpd = (safeSpd - 35) / 55;
    const spd = (normSpd < 0 ? 0 : normSpd > 1 ? 1 : normSpd) * 14.0;
    const t5 = sir * 6.0, t6 = sir * 4.0;
    const atk = this.atk, rel = this.rel;
    let e0 = this.env[0]!, e1 = this.env[1]!, e2 = this.env[2]!, e3 = this.env[3]!, e4 = this.env[4]!;
    let e5 = this.env[5]!, e6 = this.env[6]!, e7 = this.env[7]!, e8 = this.env[8]!, e9 = this.env[9]!;
    const a0 = atk[0]!, r0 = rel[0]!, a1 = atk[1]!, r1 = rel[1]!, a2 = atk[2]!, r2 = rel[2]!;
    const a3 = atk[3]!, r3 = rel[3]!, a4 = atk[4]!, r4 = rel[4]!, a5 = atk[5]!, r5 = rel[5]!;
    const a6 = atk[6]!, r6 = rel[6]!, a7 = atk[7]!, r7 = rel[7]!, a8 = atk[8]!, r8 = rel[8]!, a9 = atk[9]!, r9 = rel[9]!;

    for (let i = 0; i < count; i++) {
      const aIL = Math.abs(impL[i]!), aIR = Math.abs(impR[i]!), imp = aIL > aIR ? aIL : aIR;
      const aUL = Math.abs(uiL[i]!), aUR = Math.abs(uiR[i]!), ui = aUL > aUR ? aUL : aUR;
      e0 += (imp - e0) * (imp > e0 ? a0 : r0);
      e1 += (ui - e1) * (ui > e1 ? a1 : r1);
      const impAct = e0 > 0.2512 ? 1 : 0;
      const uiAct = e1 > 0.0158 ? 1 : 0;
      const t2 = impAct * 4.0, t3 = impAct * 8.0, t4 = impAct * 10.0, t7 = uiAct * 6.0, t8 = uiAct * 2.5;
      e2 += (t2 - e2) * (t2 > e2 ? a2 : r2);
      e3 += (t3 - e3) * (t3 > e3 ? a3 : r3);
      e4 += (t4 - e4) * (t4 > e4 ? a4 : r4);
      e5 += (t5 - e5) * (t5 > e5 ? a5 : r5);
      e6 += (t6 - e6) * (t6 > e6 ? a6 : r6);
      e7 += (t7 - e7) * (t7 > e7 ? a7 : r7);
      e8 += (t8 - e8) * (t8 > e8 ? a8 : r8);
      e9 += (spd - e9) * (spd > e9 ? a9 : r9);
      const engDb = e2 + e8, ambDb = e3 + e6 + e9, radDb = e4 + e5 + e7;
      outEng[i] = engDb > 1e-4 ? Math.exp(-(engDb > 24 ? 24 : engDb) * LN10_OVER_20) : 1;
      outAmb[i] = ambDb > 1e-4 ? Math.exp(-(ambDb > 24 ? 24 : ambDb) * LN10_OVER_20) : 1;
      outRad[i] = radDb > 1e-4 ? Math.exp(-(radDb > 24 ? 24 : radDb) * LN10_OVER_20) : 1;
    }

    this.env[0] = flushDenormal(e0); this.env[1] = flushDenormal(e1);
    this.env[2] = flushDenormal(e2); this.env[3] = flushDenormal(e3);
    this.env[4] = flushDenormal(e4); this.env[5] = flushDenormal(e5);
    this.env[6] = flushDenormal(e6); this.env[7] = flushDenormal(e7);
    this.env[8] = flushDenormal(e8); this.env[9] = flushDenormal(e9);
    if (count > 0) {
      this.gains[0] = outEng[count - 1]!;
      this.gains[1] = outAmb[count - 1]!;
      this.gains[2] = outRad[count - 1]!;
    }
  }
}

// Flat Float64Array backing sanitized AudioFrame scalar fields (zero HeapNumber writes on dynamic setFrame)
const F_DT = 0;
const F_RPM = 1; const F_LOAD = 2; const F_BRAKE = 3; const F_ESPD = 4; const F_GEAR = 5; const F_REDLINE = 6;
const F_CSPD = 7; const F_SLIP = 8; const F_OFFROAD = 9; const F_SCRAPE = 10; const F_RADDMG = 11; const F_WET = 12;
const F_WALLS = 13; const F_TUNNEL = 14; const F_TOWN = 15; const F_SEAPAN = 16;

// Float64Array indices for SoundGraph scalar mix state (zero boxing)
const G_COCKPIT = 0;
const G_TCOCKPIT = 1;
const G_PHOTO = 2;
const G_TPHOTO = 3;
const G_TUNAMB = 4;
const G_TTUNAMB = 5;
const G_CINEMA = 6;
const G_TCINEMA = 7;
const G_SIREN = 8;

/**
 * Unified 7-bus pure-TS SoundGraph running identically in AudioWorkletNode and OfflineRenderer.
 * Zero steady-state allocations per render quantum or dynamic setFrame call.
 */
export class SoundGraph {
  readonly sampleRate: number;
  readonly samples: SamplePlayer;
  readonly reverb: SpaceReverb;
  readonly cabin: CabinResonator;
  readonly ducker: SidechainDucker;
  readonly limiter: TruePeakLimiter;
  readonly listenerTracker = new ListenerTracker();

  private readonly buses: Record<BusId, { left: Float32Array; right: Float32Array }>;
  private readonly busList: Array<{ left: Float32Array; right: Float32Array }> = [];
  private readonly pendingInject: Array<{ left: Float32Array; right: Float32Array; dirty: boolean }> = [];
  private readonly modules: SoundModule[] = [];

  // Unboxed Float64Array backing for frame & listener state (zero HeapNumber boxing per frame)
  private readonly fData = new Float64Array(17);
  private readonly camPos = new Float64Array(3);
  private readonly camFwd = new Float64Array(3);
  private readonly camRight = new Float64Array(3);
  private readonly carPos = new Float64Array(3);
  private readonly carVel = new Float64Array(3);
  private readonly lsPos = new Float64Array(3);
  private readonly lsVel = new Float64Array(3);
  private readonly lsFwd = new Float64Array(3);
  private readonly lsRight = new Float64Array(3);
  private fLimiter = false;
  private fRumble: -1 | 0 | 1 = 0;
  private fTyreDamaged = false;
  private fBridgeJoint = false;
  private fBridge = false;
  private fConditions: ConditionsId = 'golden';
  private fView: CameraView = 'chase';
  private fCut = false;
  private fWheelSide: -1 | 1 | undefined = undefined;
  private readonly frameStore: AudioFrame;
  private readonly listenerState: ListenerState;
  private readonly st = new Float64Array(9);

  private revSendL!: Float32Array; private revSendR!: Float32Array;
  private revWetL!: Float32Array; private revWetR!: Float32Array;
  private cabInL!: Float32Array; private cabInR!: Float32Array;
  private cabOutL!: Float32Array; private cabOutR!: Float32Array;
  private extL!: Float32Array; private extR!: Float32Array;
  private isoL!: Float32Array; private isoR!: Float32Array;
  private fwL!: Float32Array; private fwR!: Float32Array;
  private engCabL!: Float32Array; private engCabR!: Float32Array;
  private cinemaMono!: Float32Array; private cinemaOutL!: Float32Array; private cinemaOutR!: Float32Array;
  private engDuckBuf!: Float32Array; private ambDuckBuf!: Float32Array; private radDuckBuf!: Float32Array;
  private mixL!: Float32Array; private mixR!: Float32Array;

  private readonly cockpitLpL: SmoothedBiquad; private readonly cockpitLpR: SmoothedBiquad;
  private readonly cockpitEngLpL: SmoothedBiquad; private readonly cockpitEngLpR: SmoothedBiquad;
  private readonly cockpitEngLp2L: SmoothedBiquad; private readonly cockpitEngLp2R: SmoothedBiquad;
  private readonly firewallHpL: SmoothedBiquad; private readonly firewallHpR: SmoothedBiquad;
  private readonly firewallLpL: SmoothedBiquad; private readonly firewallLpR: SmoothedBiquad;
  private readonly radioHpL: SmoothedBiquad; private readonly radioHpR: SmoothedBiquad;
  private readonly radioLpL: SmoothedBiquad; private readonly radioLpR: SmoothedBiquad;
  private readonly cinemaSpatial: SpatialProcessor;

  private readonly camSmoothCoeff: number;
  private readonly photoSmoothCoeff: number;
  private carId: CarId = 'gt3';
  private openTop = false;
  private bufferSize = 0;

  constructor(sampleRate = 48_000, initialBlockSize = 128) {
    this.sampleRate = sampleRate;
    this.samples = new SamplePlayer(sampleRate);
    this.reverb = new SpaceReverb(sampleRate, initialBlockSize);
    this.cabin = new CabinResonator(sampleRate, initialBlockSize);
    this.ducker = new SidechainDucker(sampleRate);
    this.limiter = new TruePeakLimiter(sampleRate);
    this.cinemaSpatial = new SpatialProcessor(sampleRate, initialBlockSize);

    this.st[G_PHOTO] = 1;
    this.st[G_TPHOTO] = 1;
    this.st[G_TUNAMB] = 1;
    this.st[G_TTUNAMB] = 1;

    const def = defaultAudioFrame();
    const f = this.fData;
    f[F_DT] = def.dt; f[F_RPM] = def.engine.rpm; f[F_GEAR] = def.engine.gear; f[F_REDLINE] = def.engine.redline;
    f[F_SEAPAN] = def.env.seaPan;
    this.camPos.set(def.camera.pos); this.camFwd.set(def.camera.fwd); this.camRight.set(def.camera.right);
    this.carPos.set(def.camera.carPos); this.carVel.set(def.camera.carVel);
    this.lsPos.set(def.camera.pos); this.lsFwd.set(def.camera.fwd); this.lsRight.set(def.camera.right);

    const self = this;
    const camPosVec = this.camPos as unknown as Vec3;
    const camFwdVec = this.camFwd as unknown as Vec3;
    const camRightVec = this.camRight as unknown as Vec3;
    const carPosVec = this.carPos as unknown as Vec3;
    const carVelVec = this.carVel as unknown as Vec3;
    this.frameStore = {
      get dt() { return f[F_DT]!; },
      engine: {
        get rpm() { return f[F_RPM]!; }, get load() { return f[F_LOAD]!; }, get brake() { return f[F_BRAKE]!; },
        get speed() { return f[F_ESPD]!; }, get gear() { return f[F_GEAR]!; }, get redline() { return f[F_REDLINE]!; },
        get limiter() { return self.fLimiter; },
      },
      chassis: {
        get speed() { return f[F_CSPD]!; }, get slip() { return f[F_SLIP]!; }, get offroad() { return f[F_OFFROAD]!; },
        get scrape() { return f[F_SCRAPE]!; }, get rumble() { return self.fRumble; }, get tyreDamaged() { return self.fTyreDamaged; },
        get radiatorDamage() { return f[F_RADDMG]!; }, get bridgeJoint() { return self.fBridgeJoint; }, get wet() { return f[F_WET]!; },
      },
      env: {
        get walls() { return f[F_WALLS]!; }, get bridge() { return self.fBridge; }, get tunnel() { return f[F_TUNNEL]!; },
        get town() { return f[F_TOWN]!; }, get conditions() { return self.fConditions; }, get seaPan() { return f[F_SEAPAN]!; },
      },
      camera: {
        get view() { return self.fView; }, pos: camPosVec, fwd: camFwdVec, right: camRightVec,
        carPos: carPosVec, carVel: carVelVec, get cut() { return self.fCut; }, get wheelSide() { return self.fWheelSide; },
      },
      _fData: f,
    } as AudioFrame;
    this.listenerState = {
      pos: this.lsPos as unknown as Vec3,
      vel: this.lsVel as unknown as Vec3,
      fwd: this.lsFwd as unknown as Vec3,
      right: this.lsRight as unknown as Vec3,
    };

    this.buses = {} as Record<BusId, { left: Float32Array; right: Float32Array }>;
    this.ensureCapacity(initialBlockSize);

    this.cockpitLpL = new SmoothedBiquad('lowpass', sampleRate, 1_600, 0.7071, 0, 0.02);
    this.cockpitLpR = new SmoothedBiquad('lowpass', sampleRate, 1_600, 0.7071, 0, 0.02);
    this.cockpitEngLpL = new SmoothedBiquad('lowpass', sampleRate, 1_850, 0.7071, 0, 0.02);
    this.cockpitEngLpR = new SmoothedBiquad('lowpass', sampleRate, 1_850, 0.7071, 0, 0.02);
    this.cockpitEngLp2L = new SmoothedBiquad('lowpass', sampleRate, 1_850, 0.7071, 0, 0.02);
    this.cockpitEngLp2R = new SmoothedBiquad('lowpass', sampleRate, 1_850, 0.7071, 0, 0.02);
    this.firewallHpL = new SmoothedBiquad('highpass', sampleRate, 55, 0.7071, 0, 0.02);
    this.firewallHpR = new SmoothedBiquad('highpass', sampleRate, 55, 0.7071, 0, 0.02);
    this.firewallLpL = new SmoothedBiquad('lowpass', sampleRate, 145, 0.85, 0, 0.02);
    this.firewallLpR = new SmoothedBiquad('lowpass', sampleRate, 145, 0.85, 0, 0.02);
    this.radioHpL = new SmoothedBiquad('highpass', sampleRate, 85, 0.7071, 0, 0.02);
    this.radioHpR = new SmoothedBiquad('highpass', sampleRate, 85, 0.7071, 0, 0.02);
    this.radioLpL = new SmoothedBiquad('lowpass', sampleRate, 4_800, 0.7071, 0, 0.02);
    this.radioLpR = new SmoothedBiquad('lowpass', sampleRate, 4_800, 0.7071, 0, 0.02);
    this.camSmoothCoeff = 1 - Math.exp(-3 / (0.06 * sampleRate));
    this.photoSmoothCoeff = 1 - Math.exp(-3 / (0.05 * sampleRate));
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufferSize) return;
    this.bufferSize = n;
    for (let i = 0; i < ALL_BUSES.length; i++) {
      const pair = { left: new Float32Array(n), right: new Float32Array(n) };
      this.buses[ALL_BUSES[i]!] = pair;
      this.busList[i] = pair;
      this.pendingInject[i] = { left: new Float32Array(n), right: new Float32Array(n), dirty: false };
    }
    this.revSendL = new Float32Array(n); this.revSendR = new Float32Array(n);
    this.revWetL = new Float32Array(n); this.revWetR = new Float32Array(n);
    this.cabInL = new Float32Array(n); this.cabInR = new Float32Array(n);
    this.cabOutL = new Float32Array(n); this.cabOutR = new Float32Array(n);
    this.extL = new Float32Array(n); this.extR = new Float32Array(n);
    this.isoL = new Float32Array(n); this.isoR = new Float32Array(n);
    this.fwL = new Float32Array(n); this.fwR = new Float32Array(n);
    this.engCabL = new Float32Array(n); this.engCabR = new Float32Array(n);
    this.cinemaMono = new Float32Array(n); this.cinemaOutL = new Float32Array(n); this.cinemaOutR = new Float32Array(n);
    this.engDuckBuf = new Float32Array(n); this.ambDuckBuf = new Float32Array(n); this.radDuckBuf = new Float32Array(n);
    this.mixL = new Float32Array(n); this.mixR = new Float32Array(n);
  }

  registerModule(mod: SoundModule): void {
    this.modules.push(mod);
    mod.setCar?.(this.carId);
    mod.setFrame?.(this.frameStore);
  }

  getListenerState(): ListenerState {
    return this.listenerState;
  }

  getCinemaDoppler(): number {
    return this.st[G_CINEMA]! > 1e-4 || this.st[G_TCINEMA]! > 1e-4 ? this.cinemaSpatial.currentDoppler : 1;
  }

  hasSubnormalState(): boolean {
    const s = this.st;
    return (
      isSubnormalNumber(s[G_COCKPIT]!) || isSubnormalNumber(s[G_PHOTO]!) ||
      isSubnormalNumber(s[G_TUNAMB]!) || isSubnormalNumber(s[G_CINEMA]!) ||
      this.samples.hasSubnormalState() || this.reverb.hasSubnormalState() ||
      this.cabin.hasSubnormalState() || this.ducker.hasSubnormalState() ||
      this.cockpitLpL.hasSubnormalState() || this.cockpitLpR.hasSubnormalState() ||
      this.cockpitEngLpL.hasSubnormalState() || this.cockpitEngLpR.hasSubnormalState() ||
      this.cockpitEngLp2L.hasSubnormalState() || this.cockpitEngLp2R.hasSubnormalState() ||
      this.firewallHpL.hasSubnormalState() || this.firewallHpR.hasSubnormalState() ||
      this.firewallLpL.hasSubnormalState() || this.firewallLpR.hasSubnormalState() ||
      this.radioHpL.hasSubnormalState() || this.radioHpR.hasSubnormalState() ||
      this.radioLpL.hasSubnormalState() || this.radioLpR.hasSubnormalState() ||
      this.cinemaSpatial.hasSubnormalState()
    );
  }

  setCar(id: CarId): void {
    if (sampleCarOf(this.carId) !== sampleCarOf(id)) this.samples.unloadCar(sampleCarOf(this.carId));
    this.carId = id;
    this.fData[F_REDLINE] = carById(id).spec.redlineRpm;
    this.openTop = id === 'vanquish' || id === '720s';
    this.cabin.setOpenTop(this.openTop);
    const lpHz = this.openTop ? 5_800 : 1_600;
    const engLpHz = this.openTop ? 5_800 : 1_850;
    this.cockpitLpL.setTarget(lpHz, 0.7071); this.cockpitLpR.setTarget(lpHz, 0.7071);
    this.cockpitEngLpL.setTarget(engLpHz, 0.7071); this.cockpitEngLpR.setTarget(engLpHz, 0.7071);
    this.cockpitEngLp2L.setTarget(engLpHz, 0.7071); this.cockpitEngLp2R.setTarget(engLpHz, 0.7071);
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setCar?.(id);
  }

  getCar(): CarId {
    return this.carId;
  }

  /** Copy and sanitise incoming frame into Float64Array-backed store (zero allocations). */
  setFrame(frame: AudioFrame): void {
    const f = this.fData;
    const s = this.st;
    const rawDt = frame.dt;
    f[F_DT] = rawDt - rawDt === 0 ? (rawDt < 0 ? 0 : rawDt > 0.25 ? 0.25 : rawDt) : 1 / 60;

    const fe = frame.engine;
    const rpm = fe.rpm; f[F_RPM] = rpm - rpm === 0 ? (rpm < 0 ? 0 : rpm > 30_000 ? 30_000 : rpm) : 0;
    const ld = fe.load; f[F_LOAD] = ld - ld === 0 ? (ld < 0 ? 0 : ld > 1 ? 1 : ld) : 0;
    const brk = fe.brake; f[F_BRAKE] = brk - brk === 0 ? (brk < 0 ? 0 : brk > 1 ? 1 : brk) : 0;
    const espd = fe.speed; f[F_ESPD] = espd - espd === 0 ? (espd < 0 ? 0 : espd > 250 ? 250 : espd) : 0;
    const gear = fe.gear - fe.gear === 0 ? Math.round(fe.gear) : 1;
    f[F_GEAR] = gear < -1 ? -1 : gear > 12 ? 12 : gear;
    const rl = fe.redline; f[F_REDLINE] = rl - rl === 0 ? (rl < 1000 ? 1000 : rl > 30_000 ? 30_000 : rl) : 7500;
    this.fLimiter = Boolean(fe.limiter);

    const fc = frame.chassis;
    const cspd = fc.speed; f[F_CSPD] = cspd - cspd === 0 ? (cspd < 0 ? 0 : cspd > 250 ? 250 : cspd) : 0;
    const slp = fc.slip; f[F_SLIP] = slp - slp === 0 ? (slp < 0 ? 0 : slp > 1 ? 1 : slp) : 0;
    const off = fc.offroad; f[F_OFFROAD] = off - off === 0 ? (off < 0 ? 0 : off > 1 ? 1 : off) : 0;
    const scr = fc.scrape; f[F_SCRAPE] = scr - scr === 0 ? (scr < 0 ? 0 : scr > 100 ? 100 : scr) : 0;
    this.fRumble = fc.rumble === -1 ? -1 : fc.rumble === 1 ? 1 : 0;
    this.fTyreDamaged = Boolean(fc.tyreDamaged);
    const rad = fc.radiatorDamage; f[F_RADDMG] = rad - rad === 0 ? (rad < 0 ? 0 : rad > 1 ? 1 : rad) : 0;
    this.fBridgeJoint = Boolean(fc.bridgeJoint);
    const wet = fc.wet; f[F_WET] = wet - wet === 0 ? (wet < 0 ? 0 : wet > 1 ? 1 : wet) : 0;

    const fnv = frame.env;
    const rw = fnv.walls; const walls = rw - rw === 0 ? (rw < 0 ? 0 : rw > 1 ? 1 : rw) : 0;
    const bridge = Boolean(fnv.bridge);
    const rt = fnv.tunnel; const tunnel = rt - rt === 0 ? (rt < 0 ? 0 : rt > 1 ? 1 : rt) : 0;
    const envChanged = f[F_WALLS] !== walls || this.fBridge !== bridge || f[F_TUNNEL] !== tunnel;
    f[F_WALLS] = walls;
    this.fBridge = bridge;
    if (f[F_TUNNEL] !== tunnel) {
      f[F_TUNNEL] = tunnel;
      s[G_TTUNAMB] = Math.exp(-18 * tunnel * LN10_OVER_20);
    }
    const rtw = fnv.town; f[F_TOWN] = rtw - rtw === 0 ? (rtw < 0 ? 0 : rtw > 1 ? 1 : rtw) : 0;
    this.fConditions = fnv.conditions;
    const rsp = fnv.seaPan; f[F_SEAPAN] = rsp - rsp === 0 ? (rsp < -1 ? -1 : rsp > 1 ? 1 : rsp) : 0;

    const fcam = frame.camera;
    const viewChanged = this.fView !== fcam.view;
    this.fView = fcam.view;
    const cp = this.camPos, sp = fcam.pos;
    const cpx = sp[0] - sp[0] === 0 ? sp[0] : 0;
    const cpy = sp[1] - sp[1] === 0 ? sp[1] : 2;
    const cpz = sp[2] - sp[2] === 0 ? sp[2] : 0;
    const posChanged = cp[0] !== cpx || cp[1] !== cpy || cp[2] !== cpz;
    if (posChanged) { cp[0] = cpx; cp[1] = cpy; cp[2] = cpz; }
    const cf = this.camFwd, sf = fcam.fwd;
    cf[0] = sf[0] - sf[0] === 0 ? sf[0] : 0; cf[1] = sf[1] - sf[1] === 0 ? sf[1] : 0; cf[2] = sf[2] - sf[2] === 0 ? sf[2] : -1;
    const cr = this.camRight, sr = fcam.right;
    cr[0] = sr[0] - sr[0] === 0 ? sr[0] : 1; cr[1] = sr[1] - sr[1] === 0 ? sr[1] : 0; cr[2] = sr[2] - sr[2] === 0 ? sr[2] : 0;
    const kp = this.carPos, skp = fcam.carPos;
    kp[0] = skp[0] - skp[0] === 0 ? skp[0] : 0; kp[1] = skp[1] - skp[1] === 0 ? skp[1] : 0.6; kp[2] = skp[2] - skp[2] === 0 ? skp[2] : 0;
    const kv = this.carVel, skv = fcam.carVel;
    const vx = skv[0]; kv[0] = vx - vx === 0 ? (vx < -180 ? -180 : vx > 180 ? 180 : vx) : 0;
    const vy = skv[1]; kv[1] = vy - vy === 0 ? (vy < -180 ? -180 : vy > 180 ? 180 : vy) : 0;
    const vz = skv[2]; kv[2] = vz - vz === 0 ? (vz < -180 ? -180 : vz > 180 ? 180 : vz) : 0;
    const cut = Boolean(fcam.cut);
    this.fCut = cut;
    this.fWheelSide = fcam.wheelSide;

    const camPosVec = this.camPos as unknown as Vec3;
    const carVelVec = this.carVel as unknown as Vec3;
    const lsVel = this.lsVel;
    if (posChanged || cut || lsVel[0] !== 0 || lsVel[1] !== 0 || lsVel[2] !== 0) {
      const vel = this.listenerTracker.updateFrom(camPosVec, f, F_DT, cut, this.fView === 'cinema' ? ZERO_VEC3 : carVelVec);
      lsVel[0] = vel[0]; lsVel[1] = vel[1]; lsVel[2] = vel[2];
    }
    if (posChanged) { this.lsPos[0] = this.camPos[0]!; this.lsPos[1] = this.camPos[1]!; this.lsPos[2] = this.camPos[2]!; }
    this.lsFwd[0] = this.camFwd[0]!; this.lsFwd[1] = this.camFwd[1]!; this.lsFwd[2] = this.camFwd[2]!;
    this.lsRight[0] = this.camRight[0]!; this.lsRight[1] = this.camRight[1]!; this.lsRight[2] = this.camRight[2]!;

    // Never snap reverb on camera.cut to avoid mid-tail clicks
    if (envChanged) this.reverb.setEnvironmentFrom(f, F_WALLS, bridge, F_TUNNEL, false);

    const isCockpit = this.fView === 'cockpit';
    const isCinema = this.fView === 'cinema';
    s[G_TCOCKPIT] = isCockpit ? (this.openTop ? 0.35 : 1.0) : 0;
    s[G_TPHOTO] = this.fView === 'photo' ? 0 : 1;
    s[G_TCINEMA] = isCinema ? 1 : 0;

    if (viewChanged || cut) {
      const radioLpHz = isCockpit ? 15_000 : 4_800;
      if (cut) {
        s[G_COCKPIT] = s[G_TCOCKPIT]!;
        s[G_PHOTO] = s[G_TPHOTO]!;
        s[G_TUNAMB] = s[G_TTUNAMB]!;
        s[G_CINEMA] = s[G_TCINEMA]!;
        this.radioLpL.snap(radioLpHz, 0.7071);
        this.radioLpR.snap(radioLpHz, 0.7071);
      } else {
        this.radioLpL.setTarget(radioLpHz, 0.7071);
        this.radioLpR.setTarget(radioLpHz, 0.7071);
      }
    }

    const carPosVec = this.carPos as unknown as Vec3;
    const enteringCinema = isCinema && (s[G_CINEMA]! <= 1e-4 || cut);
    if (enteringCinema) {
      this.cinemaSpatial.reset();
      this.cinemaSpatial.updateFrom(this.listenerState, carPosVec, carVelVec, 10, true);
    } else if (isCinema || s[G_CINEMA]! > 1e-4) {
      this.cinemaSpatial.updateFrom(this.listenerState, carPosVec, carVelVec, 10, cut);
    }

    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setFrame?.(this.frameStore);
  }

  setTraffic(voices: readonly TrafficAudioVoice[]): void {
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setTraffic?.(voices);
  }

  setPolice(state: PoliceAudioState): void {
    let maxProx = 0;
    const camPos = this.frameStore.camera.pos;
    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i]!;
      if (u.siren === 'off') continue;
      const ux = finiteOr(u.pos[0], 0) - camPos[0];
      const uy = finiteOr(u.pos[1], 0) - camPos[1];
      const uz = finiteOr(u.pos[2], 0) - camPos[2];
      const d = Math.sqrt(ux * ux + uy * uy + uz * uz);
      const prox = 1 / (1 + Math.pow(d / 22, 1.35));
      if (prox > maxProx) maxProx = prox;
    }
    // A muted siren must not lower the radio or ambience.
    this.st[G_SIREN] = maxProx > 0.5 ? clamp01(state.volume ?? 1) : 0;
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setPolice?.(state);
  }

  setSirenProximity(proximity: number): void {
    this.st[G_SIREN] = clamp01(proximity) > 0.5 ? 1 : 0;
  }

  handleEvent(event: AudioEvent): void {
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.handleEvent?.(event);
  }

  injectBus(bus: BusId, left: Float32Array, right: Float32Array): void {
    const n = left.length;
    this.ensureCapacity(n);
    const busIdx = ALL_BUSES.indexOf(bus);
    if (busIdx < 0) return;
    const slot = this.pendingInject[busIdx]!;
    if (!slot.dirty) {
      slot.left.fill(0);
      slot.right.fill(0);
      slot.dirty = true;
    }
    const rLen = right.length;
    for (let i = 0; i < n; i++) {
      const l = left[i]!, r = i < rLen ? right[i]! : l;
      slot.left[i] = slot.left[i]! + (l - l === 0 ? l : 0);
      slot.right[i] = slot.right[i]! + (r - r === 0 ? r : 0);
    }
  }

  reset(): void {
    this.samples.stopAll();
    this.reverb.reset(); this.cabin.reset(); this.ducker.reset(); this.limiter.reset();
    this.cockpitLpL.reset(); this.cockpitLpR.reset();
    this.cockpitEngLpL.reset(); this.cockpitEngLpR.reset();
    this.cockpitEngLp2L.reset(); this.cockpitEngLp2R.reset();
    this.firewallHpL.reset(); this.firewallHpR.reset();
    this.firewallLpL.reset(); this.firewallLpR.reset();
    this.radioHpL.reset(); this.radioHpR.reset();
    this.radioLpL.reset(); this.radioLpR.reset();
    this.cinemaSpatial.reset();
    this.listenerTracker.reset();
  }

  /** Render one audio quantum through the full 7-bus graph, reverb, ducker, cockpit/cinema/radio EQ, and 4x FIR limiter. */
  render(outL: Float32Array, outR: Float32Array, radioInL?: Float32Array, radioInR?: Float32Array): void {
    const n = outL.length;
    this.ensureCapacity(n);
    const s = this.st;

    for (let b = 0; b < 7; b++) {
      const bus = this.busList[b]!, inj = this.pendingInject[b]!;
      if (inj.dirty) {
        for (let i = 0; i < n; i++) { bus.left[i] = inj.left[i]!; bus.right[i] = inj.right[i]!; }
        inj.dirty = false;
      } else {
        bus.left.fill(0, 0, n);
        bus.right.fill(0, 0, n);
      }
    }

    if (radioInL) {
      const radL = this.buses.radio.left, radR = this.buses.radio.right;
      const srcR = radioInR ?? radioInL;
      const rLen = Math.min(n, radioInL.length, srcR.length);
      for (let i = 0; i < rLen; i++) {
        const l = radioInL[i]!, r = srcR[i]!;
        radL[i] = radL[i]! + (l - l === 0 ? l : 0);
        radR[i] = radR[i]! + (r - r === 0 ? r : 0);
      }
    }

    this.samples.updateSpatial(this.listenerState);
    this.samples.renderAll(this.buses, n);
    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.render(this.buses, this.frameStore, n, this.listenerState);
    }

    for (let b = 0; b < 7; b++) {
      const bL = this.busList[b]!.left, bR = this.busList[b]!.right;
      for (let i = 0; i < n; i++) {
        const vl = bL[i]!, vr = bR[i]!;
        if (vl - vl !== 0) bL[i] = 0;
        if (vr - vr !== 0) bR[i] = 0;
      }
    }

    const engL = this.buses.engine.left, engR = this.buses.engine.right;
    const chaL = this.buses.chassis.left, chaR = this.buses.chassis.right;
    const impL = this.buses.impact.left, impR = this.buses.impact.right;
    const wrdL = this.buses.world.left, wrdR = this.buses.world.right;
    const ambL = this.buses.ambience.left, ambR = this.buses.ambience.right;
    const uiL = this.buses.ui.left, uiR = this.buses.ui.right;
    const radL = this.buses.radio.left, radR = this.buses.radio.right;

    // Smooth 60 ms cinema crossfade (keeps cinemaSpatial running while mix > 0)
    const camC = this.camSmoothCoeff;
    let cinemaMix = s[G_CINEMA]!;
    const tCinemaMix = s[G_TCINEMA]!;
    if (cinemaMix > 1e-4 || tCinemaMix > 1e-4) {
      const mono = this.cinemaMono, cOutL = this.cinemaOutL, cOutR = this.cinemaOutR;
      for (let i = 0; i < n; i++) mono[i] = (engL[i]! + engR[i]!) * 0.5;
      this.cinemaSpatial.processBlock(mono, cOutL, cOutR, false, n);
      for (let i = 0; i < n; i++) {
        cinemaMix += (tCinemaMix - cinemaMix) * camC;
        engL[i] = engL[i]! + (cOutL[i]! - engL[i]!) * cinemaMix;
        engR[i] = engR[i]! + (cOutR[i]! - engR[i]!) * cinemaMix;
      }
      s[G_CINEMA] = cinemaMix > -1e-24 && cinemaMix < 1e-24 ? 0 : cinemaMix;
    }

    this.radioHpL.processBlock(radL, n); this.radioHpR.processBlock(radR, n);
    this.radioLpL.processBlock(radL, n); this.radioLpR.processBlock(radR, n);

    const revSendL = this.revSendL, revSendR = this.revSendR;
    const cabInL = this.cabInL, cabInR = this.cabInR;
    const isCockpitActive = s[G_COCKPIT]! > 1e-4 || s[G_TCOCKPIT]! > 1e-4;
    for (let i = 0; i < n; i++) {
      revSendL[i] = engL[i]! + chaL[i]! * 0.5 + impL[i]! * 0.8 + wrdL[i]! * 0.9;
      revSendR[i] = engR[i]! + chaR[i]! * 0.5 + impR[i]! * 0.8 + wrdR[i]! * 0.9;
    }
    this.reverb.processBlock(revSendL, revSendR, this.revWetL, this.revWetR, false, n);

    const engDuck = this.engDuckBuf, ambDuck = this.ambDuckBuf, radDuck = this.radDuckBuf;
    this.ducker.processBlock(
      impL, impR, uiL, uiR, s, G_SIREN, this.fData, F_CSPD, n, engDuck, ambDuck, radDuck,
    );

    const extL = this.extL, extR = this.extR, revWetL = this.revWetL, revWetR = this.revWetR;
    const fwL = this.fwL, fwR = this.fwR;
    const photoC = this.photoSmoothCoeff;
    let photoDim = s[G_PHOTO]!, tunAmb = s[G_TUNAMB]!;
    const tPhotoDim = s[G_TPHOTO]!, tTunAmb = s[G_TTUNAMB]!;
    const photoSpan = 1 - PHOTO_FLOOR;

    for (let i = 0; i < n; i++) {
      photoDim += (tPhotoDim - photoDim) * photoC;
      tunAmb += (tTunAmb - tunAmb) * camC;
      const gEng = engDuck[i]! * photoDim;
      const gAmb = ambDuck[i]! * tunAmb * (PHOTO_FLOOR + photoSpan * photoDim);
      const eL = engL[i]! * gEng, eR = engR[i]! * gEng;
      extL[i] = eL + (chaL[i]! + impL[i]! + wrdL[i]! + revWetL[i]!) * photoDim + ambL[i]! * gAmb;
      extR[i] = eR + (chaR[i]! + impR[i]! + wrdR[i]! + revWetR[i]!) * photoDim + ambR[i]! * gAmb;
      if (isCockpitActive) { fwL[i] = eL; fwR[i] = eR; }
    }

    const isoL = this.isoL, isoR = this.isoR, engCabL = this.engCabL, engCabR = this.engCabR;
    if (isCockpitActive) {
      this.cockpitLpL.processBlockTo(extL, isoL, n); this.cockpitLpR.processBlockTo(extR, isoR, n);
      this.cockpitEngLpL.processBlockTo(fwL, engCabL, n); this.cockpitEngLpR.processBlockTo(fwR, engCabR, n);
      this.cockpitEngLp2L.processBlock(engCabL, n); this.cockpitEngLp2R.processBlock(engCabR, n);
      this.firewallHpL.processBlock(fwL, n); this.firewallHpR.processBlock(fwR, n);
      this.firewallLpL.processBlock(fwL, n); this.firewallLpR.processBlock(fwR, n);
      for (let i = 0; i < n; i++) {
        cabInL[i] = isoL[i]! * 0.72 + engCabL[i]! * 0.65 + fwL[i]! * 0.45;
        cabInR[i] = isoR[i]! * 0.72 + engCabR[i]! * 0.65 + fwR[i]! * 0.45;
      }
      this.cabin.processBlock(cabInL, cabInR, this.cabOutL, this.cabOutR, false, n);
    }

    const mixL = this.mixL, mixR = this.mixR, cabOutL = this.cabOutL, cabOutR = this.cabOutR;
    const engCabGain = 1.04, firewallGain = 0.36;
    let cockpitMix = s[G_COCKPIT]!, pDim2 = s[G_PHOTO]!;
    const tCockpitMix = s[G_TCOCKPIT]!;

    for (let i = 0; i < n; i++) {
      cockpitMix += (tCockpitMix - cockpitMix) * camC;
      pDim2 += (tPhotoDim - pDim2) * photoC;
      let sL = extL[i]!, sR = extR[i]!;
      if (isCockpitActive) {
        const cL = isoL[i]! * COCKPIT_ISO_GAIN + engCabL[i]! * engCabGain + fwL[i]! * firewallGain + cabOutL[i]! * pDim2;
        const cR = isoR[i]! * COCKPIT_ISO_GAIN + engCabR[i]! * engCabGain + fwR[i]! * firewallGain + cabOutR[i]! * pDim2;
        sL = sL + (cL - sL) * cockpitMix;
        sR = sR + (cR - sR) * cockpitMix;
      }
      const gRad = radDuck[i]! * (PHOTO_FLOOR + photoSpan * pDim2);
      mixL[i] = sL + uiL[i]! + radL[i]! * gRad;
      mixR[i] = sR + uiR[i]! + radR[i]! * gRad;
    }

    s[G_COCKPIT] = cockpitMix > -1e-24 && cockpitMix < 1e-24 ? 0 : cockpitMix;
    s[G_PHOTO] = pDim2 > -1e-24 && pDim2 < 1e-24 ? 0 : pDim2;
    s[G_TUNAMB] = tunAmb > -1e-24 && tunAmb < 1e-24 ? 0 : tunAmb;
    this.limiter.processBlock(mixL, mixR, outL, outR, n);
  }
}
