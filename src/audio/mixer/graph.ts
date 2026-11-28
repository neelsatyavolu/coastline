/** Unified pure-TS 7-bus SoundGraph, block-level SidechainDucker, and 4x FIR TruePeakLimiter. */

import {
  besselI0,
  clamp01,
  dbToGain,
  finiteOr,
  flushDenormal,
  isSubnormalNumber,
  lerp,
  SmoothedBiquad,
} from '../dsp/primitives';
import { CabinResonator, SpaceReverb } from '../dsp/reverb';
import { ListenerTracker, SpatialProcessor } from '../dsp/spatial';
import { SamplePlayer } from '../samples/player';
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
const TP_TAPS = 16;
const TP_RING = 16;
const TP_MASK = TP_RING - 1;
const ZERO_VEC3: Vec3 = [0, 0, 0];
const ALL_BUSES: readonly BusId[] = ['engine', 'chassis', 'impact', 'world', 'ambience', 'ui', 'radio'];

function san(v: number, lo: number, hi: number, def: number): number {
  return Number.isFinite(v) ? (v < lo ? lo : v > hi ? hi : v) : def;
}

function syncVec3(dst: [number, number, number], src: Vec3, dx: number, dy: number, dz: number): boolean {
  const x = Number.isFinite(src[0]) ? src[0] : dx;
  const y = Number.isFinite(src[1]) ? src[1] : dy;
  const z = Number.isFinite(src[2]) ? src[2] : dz;
  if (dst[0] === x && dst[1] === y && dst[2] === z) return false;
  dst[0] = x;
  dst[1] = y;
  dst[2] = z;
  return true;
}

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
 * aligned 16-sample lookahead window, -1.5 dBFS threshold, 1 ms attack / 60 ms release, ±0.891 clamp.
 */
export class TruePeakLimiter {
  private readonly bufL = new Float32Array(TP_RING);
  private readonly bufR = new Float32Array(TP_RING);
  private readonly peakRing = new Float32Array(TP_RING);
  private idx = 0;
  private gain = 1;
  private readonly atkCoeff: number;
  private readonly relCoeff: number;

  constructor(sampleRate: number) {
    this.atkCoeff = 1 - Math.exp(-4 / (0.001 * sampleRate));
    this.relCoeff = 1 - Math.exp(-1 / (0.06 * sampleRate));
  }

  reset(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.peakRing.fill(0);
    this.idx = 0;
    this.gain = 1;
  }

  processBlock(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, count = inL.length): void {
    const bufL = this.bufL, bufR = this.bufR, peakRing = this.peakRing;
    const atk = this.atkCoeff, rel = this.relCoeff;
    const p1 = TP_PHASE_1, p2 = TP_PHASE_2, p3 = TP_PHASE_3;
    let idx = this.idx;
    let gain = this.gain - this.gain === 0 ? this.gain : 1;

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
        const nextGain = gain + (targetGain - gain) * atk;
        const maxSafe = winPeak > 1e-6 ? LIMITER_THRESHOLD / winPeak : 1;
        gain = nextGain < maxSafe ? nextGain : maxSafe;
      } else {
        gain += (targetGain - gain) * rel;
      }

      outL[i] = Math.max(-LIMITER_CEILING, Math.min(LIMITER_CEILING, delL * gain));
      outR[i] = Math.max(-LIMITER_CEILING, Math.min(LIMITER_CEILING, delR * gain));
    }
    this.idx = idx;
    this.gain = gain;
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
  engineGain = 1;
  ambienceGain = 1;
  radioGain = 1;

  constructor(sampleRate: number) {
    for (let i = 0; i < 10; i++) {
      const [a, r] = DUCK_TIMES[i]!;
      this.atk[i] = a > 0 ? 1 - Math.exp(-3 / (a * sampleRate)) : 1;
      this.rel[i] = r > 0 ? 1 - Math.exp(-3 / (r * sampleRate)) : 1;
    }
  }

  reset(): void {
    this.env.fill(0);
    this.engineGain = this.ambienceGain = this.radioGain = 1;
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < 10; i++) if (isSubnormalNumber(this.env[i]!)) return true;
    return false;
  }

  step(impactAbs: number, uiAbs: number, sirenProx: number, speedMps: number): void {
    const e = this.env, atk = this.atk, rel = this.rel;
    const imp = finiteOr(impactAbs, 0), ui = finiteOr(uiAbs, 0);
    const sir = clamp01(sirenProx) > 0.5 ? 1 : 0;
    const spd = clamp01((finiteOr(speedMps, 0) - 35) / 55) * 14.0;
    e[0] = e[0]! + (imp - e[0]!) * (imp > e[0]! ? atk[0]! : rel[0]!);
    e[1] = e[1]! + (ui - e[1]!) * (ui > e[1]! ? atk[1]! : rel[1]!);
    const impAct = e[0]! > 0.2512 ? 1 : 0;
    const uiAct = e[1]! > 0.0158 ? 1 : 0;
    const t = [0, 0, impAct * 4, impAct * 8, impAct * 10, sir * 6, sir * 4, uiAct * 6, uiAct * 2.5, spd];
    for (let i = 2; i < 10; i++) e[i] = e[i]! + (t[i]! - e[i]!) * (t[i]! > e[i]! ? atk[i]! : rel[i]!);
    const engDb = Math.min(24, e[2]! + e[8]!);
    const ambDb = Math.min(24, e[3]! + e[6]! + e[9]!);
    const radDb = Math.min(24, e[4]! + e[5]! + e[7]!);
    this.engineGain = engDb > 1e-4 ? Math.exp(-engDb * LN10_OVER_20) : 1;
    this.ambienceGain = ambDb > 1e-4 ? Math.exp(-ambDb * LN10_OVER_20) : 1;
    this.radioGain = radDb > 1e-4 ? Math.exp(-radDb * LN10_OVER_20) : 1;
  }

  processBlock(
    impL: Float32Array, impR: Float32Array, uiL: Float32Array, uiR: Float32Array,
    sirenProx: number, speedMps: number, count: number,
    outEng: Float32Array, outAmb: Float32Array, outRad: Float32Array,
  ): void {
    const sir = clamp01(sirenProx) > 0.5 ? 1 : 0;
    const spd = clamp01((finiteOr(speedMps, 0) - 35) / 55) * 14.0;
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
      this.engineGain = outEng[count - 1]!;
      this.ambienceGain = outAmb[count - 1]!;
      this.radioGain = outRad[count - 1]!;
    }
  }
}

interface MutableAudioFrame {
  dt: number;
  engine: { rpm: number; load: number; brake: number; speed: number; gear: number; redline: number; limiter: boolean };
  chassis: {
    speed: number; slip: number; offroad: number; scrape: number; rumble: -1 | 0 | 1;
    tyreDamaged: boolean; radiatorDamage: number; bridgeJoint: boolean; wet: number;
  };
  env: { walls: number; bridge: boolean; tunnel: number; town: number; conditions: ConditionsId; seaPan: number };
  camera: {
    view: CameraView; pos: [number, number, number]; fwd: [number, number, number]; right: [number, number, number];
    carPos: [number, number, number]; carVel: [number, number, number]; cut: boolean; wheelSide?: -1 | 1;
  };
}

/**
 * Unified 7-bus pure-TS SoundGraph running identically in AudioWorkletNode and OfflineRenderer.
 * Zero steady-state allocations per render quantum or setFrame call.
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
  private readonly frameStore: MutableAudioFrame;
  private readonly listenerState: {
    pos: [number, number, number]; vel: [number, number, number];
    fwd: [number, number, number]; right: [number, number, number];
  };

  // Scratch buffers allocated in ensureCapacity()
  private revSendL!: Float32Array; private revSendR!: Float32Array;
  private revWetL!: Float32Array; private revWetR!: Float32Array;
  private cabInL!: Float32Array; private cabInR!: Float32Array;
  private cabOutL!: Float32Array; private cabOutR!: Float32Array;
  private extL!: Float32Array; private extR!: Float32Array;
  private isoL!: Float32Array; private isoR!: Float32Array;
  private fwL!: Float32Array; private fwR!: Float32Array;
  private cinemaMono!: Float32Array;
  private engDuckBuf!: Float32Array; private ambDuckBuf!: Float32Array; private radDuckBuf!: Float32Array;
  private mixL!: Float32Array; private mixR!: Float32Array;

  private readonly cockpitLpL: SmoothedBiquad; private readonly cockpitLpR: SmoothedBiquad;
  private readonly firewallHpL: SmoothedBiquad; private readonly firewallHpR: SmoothedBiquad;
  private readonly firewallLpL: SmoothedBiquad; private readonly firewallLpR: SmoothedBiquad;
  private readonly radioHpL: SmoothedBiquad; private readonly radioHpR: SmoothedBiquad;
  private readonly radioLpL: SmoothedBiquad; private readonly radioLpR: SmoothedBiquad;
  private readonly cinemaSpatial: SpatialProcessor;

  private readonly camSmoothCoeff: number;
  private readonly photoSmoothCoeff: number;
  private cockpitMix = 0; private targetCockpitMix = 0;
  private photoDim = 1; private targetPhotoDim = 1;
  private tunnelAmbGain = 1; private targetTunnelAmbGain = 1;
  private carId: CarId = 'gt3';
  private openTop = false;
  private sirenProximity = 0;
  private bufferSize = 0;

  constructor(sampleRate = 48_000, initialBlockSize = 128) {
    this.sampleRate = sampleRate;
    this.samples = new SamplePlayer(sampleRate);
    this.reverb = new SpaceReverb(sampleRate, initialBlockSize);
    this.cabin = new CabinResonator(sampleRate, initialBlockSize);
    this.ducker = new SidechainDucker(sampleRate);
    this.limiter = new TruePeakLimiter(sampleRate);
    this.cinemaSpatial = new SpatialProcessor(sampleRate, initialBlockSize);

    const def = defaultAudioFrame();
    this.frameStore = {
      dt: def.dt,
      engine: { ...def.engine },
      chassis: { ...def.chassis },
      env: { ...def.env },
      camera: {
        view: def.camera.view,
        pos: [...def.camera.pos], fwd: [...def.camera.fwd], right: [...def.camera.right],
        carPos: [...def.camera.carPos], carVel: [...def.camera.carVel], cut: false,
      },
    };
    this.listenerState = {
      pos: [...def.camera.pos], vel: [0, 0, 0], fwd: [...def.camera.fwd], right: [...def.camera.right],
    };

    this.buses = {} as Record<BusId, { left: Float32Array; right: Float32Array }>;
    this.ensureCapacity(initialBlockSize);

    this.cockpitLpL = new SmoothedBiquad('lowpass', sampleRate, 1_600, 0.7071, 0, 0.02);
    this.cockpitLpR = new SmoothedBiquad('lowpass', sampleRate, 1_600, 0.7071, 0, 0.02);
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
    this.cinemaMono = new Float32Array(n);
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
    return this.frameStore.camera.view === 'cinema' ? this.cinemaSpatial.currentDoppler : 1;
  }

  hasSubnormalState(): boolean {
    return (
      this.reverb.hasSubnormalState() || this.cabin.hasSubnormalState() || this.ducker.hasSubnormalState() ||
      this.cockpitLpL.hasSubnormalState() || this.cockpitLpR.hasSubnormalState() ||
      this.firewallHpL.hasSubnormalState() || this.firewallHpR.hasSubnormalState() ||
      this.firewallLpL.hasSubnormalState() || this.firewallLpR.hasSubnormalState() ||
      this.radioHpL.hasSubnormalState() || this.radioHpR.hasSubnormalState() ||
      this.radioLpL.hasSubnormalState() || this.radioLpR.hasSubnormalState() ||
      this.cinemaSpatial.hasSubnormalState()
    );
  }

  setCar(id: CarId): void {
    if (this.carId !== id) this.samples.unloadCar(this.carId);
    this.carId = id;
    this.openTop = id === 'vanquish';
    this.cabin.setOpenTop(this.openTop);
    const lpHz = this.openTop ? 5_800 : 1_600;
    this.cockpitLpL.setTarget(lpHz, 0.7071);
    this.cockpitLpR.setTarget(lpHz, 0.7071);
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setCar?.(id);
  }

  getCar(): CarId {
    return this.carId;
  }

  /** Copy and sanitise incoming frame into pre-allocated mutable store (zero allocations). */
  setFrame(frame: AudioFrame): void {
    const dst = this.frameStore;
    const dt = san(frame.dt, 0, 0.25, 1 / 60);
    if (dst.dt !== dt) dst.dt = dt;

    const eng = dst.engine, fe = frame.engine;
    const rpm = san(fe.rpm, 0, 30_000, 0), load = san(fe.load, 0, 1, 0), brake = san(fe.brake, 0, 1, 0);
    const eSpd = san(fe.speed, 0, 250, 0), redline = san(fe.redline, 1000, 30_000, 7500);
    const gear = san(Math.round(Number.isFinite(fe.gear) ? fe.gear : 1), -1, 12, 1);
    if (eng.rpm !== rpm) eng.rpm = rpm;
    if (eng.load !== load) eng.load = load;
    if (eng.brake !== brake) eng.brake = brake;
    if (eng.speed !== eSpd) eng.speed = eSpd;
    if (eng.gear !== gear) eng.gear = gear;
    if (eng.redline !== redline) eng.redline = redline;
    eng.limiter = Boolean(fe.limiter);

    const ch = dst.chassis, fc = frame.chassis;
    const cSpd = san(fc.speed, 0, 250, 0), slip = san(fc.slip, 0, 1, 0), offroad = san(fc.offroad, 0, 1, 0);
    const scrape = san(fc.scrape, 0, 100, 0), radDmg = san(fc.radiatorDamage, 0, 1, 0), wet = san(fc.wet, 0, 1, 0);
    if (ch.speed !== cSpd) ch.speed = cSpd;
    if (ch.slip !== slip) ch.slip = slip;
    if (ch.offroad !== offroad) ch.offroad = offroad;
    if (ch.scrape !== scrape) ch.scrape = scrape;
    ch.rumble = fc.rumble === -1 ? -1 : fc.rumble === 1 ? 1 : 0;
    ch.tyreDamaged = Boolean(fc.tyreDamaged);
    if (ch.radiatorDamage !== radDmg) ch.radiatorDamage = radDmg;
    ch.bridgeJoint = Boolean(fc.bridgeJoint);
    if (ch.wet !== wet) ch.wet = wet;

    const env = dst.env, fnv = frame.env;
    const walls = san(fnv.walls, 0, 1, 0), bridge = Boolean(fnv.bridge);
    const tunnel = san(fnv.tunnel, 0, 1, 0), town = san(fnv.town, 0, 1, 0), seaPan = san(fnv.seaPan, -1, 1, 0);
    const envChanged = env.walls !== walls || env.bridge !== bridge || env.tunnel !== tunnel;
    if (env.walls !== walls) env.walls = walls;
    env.bridge = bridge;
    if (env.tunnel !== tunnel) {
      env.tunnel = tunnel;
      this.targetTunnelAmbGain = dbToGain(-18 * tunnel);
    }
    if (env.town !== town) env.town = town;
    env.conditions = fnv.conditions;
    if (env.seaPan !== seaPan) env.seaPan = seaPan;

    const cam = dst.camera, fcam = frame.camera;
    const viewChanged = cam.view !== fcam.view;
    cam.view = fcam.view;
    const posChanged = syncVec3(cam.pos, fcam.pos, 0, 2, 0);
    syncVec3(cam.fwd, fcam.fwd, 0, 0, -1);
    syncVec3(cam.right, fcam.right, 1, 0, 0);
    syncVec3(cam.carPos, fcam.carPos, 0, 0.6, 0);
    const cvx = san(fcam.carVel[0], -180, 180, 0), cvy = san(fcam.carVel[1], -180, 180, 0), cvz = san(fcam.carVel[2], -180, 180, 0);
    if (cam.carVel[0] !== cvx) cam.carVel[0] = cvx;
    if (cam.carVel[1] !== cvy) cam.carVel[1] = cvy;
    if (cam.carVel[2] !== cvz) cam.carVel[2] = cvz;
    const cut = Boolean(fcam.cut);
    cam.cut = cut;
    cam.wheelSide = fcam.wheelSide;

    const ls = this.listenerState;
    if (posChanged || cut || ls.vel[0] !== 0 || ls.vel[1] !== 0 || ls.vel[2] !== 0) {
      const vel = this.listenerTracker.update(cam.pos, dt, cut, cam.view === 'cinema' ? ZERO_VEC3 : cam.carVel);
      syncVec3(ls.vel, vel, 0, 0, 0);
    }
    if (posChanged) syncVec3(ls.pos, cam.pos, 0, 2, 0);
    syncVec3(ls.fwd, cam.fwd, 0, 0, -1);
    syncVec3(ls.right, cam.right, 1, 0, 0);

    // Never snap reverb on camera.cut to avoid mid-tail clicks
    if (envChanged) this.reverb.setEnvironment(walls, bridge, tunnel, false);

    const isCockpit = cam.view === 'cockpit';
    this.targetCockpitMix = isCockpit ? (this.openTop ? 0.35 : 1.0) : 0;
    this.targetPhotoDim = cam.view === 'photo' ? 0 : 1;
    if (viewChanged || cut) {
      const radioLpHz = isCockpit ? 15_000 : 4_800;
      if (cut) {
        this.cockpitMix = this.targetCockpitMix;
        this.photoDim = this.targetPhotoDim;
        this.tunnelAmbGain = this.targetTunnelAmbGain;
        this.radioLpL.snap(radioLpHz, 0.7071);
        this.radioLpR.snap(radioLpHz, 0.7071);
      } else {
        this.radioLpL.setTarget(radioLpHz, 0.7071);
        this.radioLpR.setTarget(radioLpHz, 0.7071);
      }
    }
    if (cam.view === 'cinema') this.cinemaSpatial.updateFrom(ls, cam.carPos, cam.carVel, 10, cut);
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setFrame?.(dst);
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
      const d = Math.hypot(
        finiteOr(u.pos[0], 0) - camPos[0],
        finiteOr(u.pos[1], 0) - camPos[1],
        finiteOr(u.pos[2], 0) - camPos[2],
      );
      const prox = 1 / (1 + Math.pow(d / 22, 1.35));
      if (prox > maxProx) maxProx = prox;
    }
    this.sirenProximity = clamp01(maxProx);
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.setPolice?.(state);
  }

  setSirenProximity(proximity: number): void {
    this.sirenProximity = clamp01(proximity);
  }

  handleEvent(event: AudioEvent): void {
    for (let i = 0; i < this.modules.length; i++) this.modules[i]!.handleEvent?.(event);
  }

  /** Inject stereo signal into a bus for the next render quantum (clears remainder so short buffers leave no stale tail). */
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
      slot.left[i] = slot.left[i]! + (Number.isFinite(l) ? l : 0);
      slot.right[i] = slot.right[i]! + (Number.isFinite(r) ? r : 0);
    }
  }

  reset(): void {
    this.samples.stopAll();
    this.reverb.reset(); this.cabin.reset(); this.ducker.reset(); this.limiter.reset();
    this.cockpitLpL.reset(); this.cockpitLpR.reset();
    this.firewallHpL.reset(); this.firewallHpR.reset();
    this.firewallLpL.reset(); this.firewallLpR.reset();
    this.radioHpL.reset(); this.radioHpR.reset();
    this.radioLpL.reset(); this.radioLpR.reset();
    this.cinemaSpatial.reset();
    this.listenerTracker.reset();
  }

  /** Render one audio quantum through the full 7-bus graph, reverb, ducker, cockpit/radio EQ, and 4x FIR limiter. */
  render(outL: Float32Array, outR: Float32Array, radioInL?: Float32Array, radioInR?: Float32Array): void {
    const n = outL.length;
    this.ensureCapacity(n);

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

    if (this.frameStore.camera.view === 'cinema') {
      const mono = this.cinemaMono;
      for (let i = 0; i < n; i++) mono[i] = (engL[i]! + engR[i]!) * 0.5;
      this.cinemaSpatial.processBlock(mono, engL, engR, false, n);
    }

    this.radioHpL.processBlock(radL, n); this.radioHpR.processBlock(radR, n);
    this.radioLpL.processBlock(radL, n); this.radioLpR.processBlock(radR, n);

    const revSendL = this.revSendL, revSendR = this.revSendR;
    const cabInL = this.cabInL, cabInR = this.cabInR;
    const isCockpitActive = this.cockpitMix > 1e-4 || this.targetCockpitMix > 1e-4;
    for (let i = 0; i < n; i++) {
      revSendL[i] = engL[i]! + chaL[i]! * 0.5 + impL[i]! * 0.8 + wrdL[i]! * 0.9;
      revSendR[i] = engR[i]! + chaR[i]! * 0.5 + impR[i]! * 0.8 + wrdR[i]! * 0.9;
    }
    this.reverb.processBlock(revSendL, revSendR, this.revWetL, this.revWetR, false, n);

    const engDuck = this.engDuckBuf, ambDuck = this.ambDuckBuf, radDuck = this.radDuckBuf;
    this.ducker.processBlock(
      impL, impR, uiL, uiR, this.sirenProximity, this.frameStore.chassis.speed, n, engDuck, ambDuck, radDuck,
    );

    const extL = this.extL, extR = this.extR, revWetL = this.revWetL, revWetR = this.revWetR;
    const fwL = this.fwL, fwR = this.fwR;
    const camC = this.camSmoothCoeff, photoC = this.photoSmoothCoeff;
    let photoDim = this.photoDim, tunAmb = this.tunnelAmbGain;
    const tPhotoDim = this.targetPhotoDim, tTunAmb = this.targetTunnelAmbGain;
    const photoAmbFloor = dbToGain(-12);

    for (let i = 0; i < n; i++) {
      photoDim += (tPhotoDim - photoDim) * photoC;
      tunAmb += (tTunAmb - tunAmb) * camC;
      const gEng = engDuck[i]! * photoDim;
      const gAmb = ambDuck[i]! * tunAmb * lerp(photoAmbFloor, 1.0, photoDim);
      const eL = engL[i]! * gEng, eR = engR[i]! * gEng;
      extL[i] = eL + (chaL[i]! + impL[i]! + wrdL[i]! + revWetL[i]!) * photoDim + ambL[i]! * gAmb;
      extR[i] = eR + (chaR[i]! + impR[i]! + wrdR[i]! + revWetR[i]!) * photoDim + ambR[i]! * gAmb;
      if (isCockpitActive) { fwL[i] = eL; fwR[i] = eR; }
    }

    const isoL = this.isoL, isoR = this.isoR;
    const cockpitIsoGain = dbToGain(-9);
    if (isCockpitActive) {
      this.cockpitLpL.processBlockTo(extL, isoL, n); this.cockpitLpR.processBlockTo(extR, isoR, n);
      this.firewallHpL.processBlock(fwL, n); this.firewallHpR.processBlock(fwR, n);
      this.firewallLpL.processBlock(fwL, n); this.firewallLpR.processBlock(fwR, n);
      for (let i = 0; i < n; i++) {
        cabInL[i] = isoL[i]! * 0.72 + fwL[i]! * 0.6;
        cabInR[i] = isoR[i]! * 0.72 + fwR[i]! * 0.6;
      }
      this.cabin.processBlock(cabInL, cabInR, this.cabOutL, this.cabOutR, false, n);
    }

    const mixL = this.mixL, mixR = this.mixR, cabOutL = this.cabOutL, cabOutR = this.cabOutR;
    const firewallGain = 1.22, photoRadFloor = dbToGain(-12);
    let cockpitMix = this.cockpitMix, pDim2 = this.photoDim;
    const tCockpitMix = this.targetCockpitMix;

    for (let i = 0; i < n; i++) {
      cockpitMix += (tCockpitMix - cockpitMix) * camC;
      pDim2 += (tPhotoDim - pDim2) * photoC;
      let sL = extL[i]!, sR = extR[i]!;
      if (isCockpitActive) {
        const cL = isoL[i]! * cockpitIsoGain + fwL[i]! * firewallGain + cabOutL[i]! * pDim2;
        const cR = isoR[i]! * cockpitIsoGain + fwR[i]! * firewallGain + cabOutR[i]! * pDim2;
        sL = sL + (cL - sL) * cockpitMix;
        sR = sR + (cR - sR) * cockpitMix;
      }
      const gRad = radDuck[i]! * lerp(photoRadFloor, 1.0, pDim2);
      mixL[i] = sL + uiL[i]! + radL[i]! * gRad;
      mixR[i] = sR + uiR[i]! + radR[i]! * gRad;
    }

    this.cockpitMix = flushDenormal(cockpitMix);
    this.photoDim = pDim2;
    this.tunnelAmbGain = tunAmb;
    this.limiter.processBlock(mixL, mixR, outL, outR, n);
  }
}
