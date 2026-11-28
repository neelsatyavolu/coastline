/** Unified pure-TS 7-bus SoundGraph, SidechainDucker, and TruePeakLimiter. */

import {
  clamp,
  clamp01,
  dbToGain,
  EnvelopeFollower,
  lerp,
  SmoothedBiquad,
} from '../dsp/primitives';
import { CabinResonator, SpaceReverb } from '../dsp/reverb';
import { ListenerTracker } from '../dsp/spatial';
import { SamplePlayer } from '../samples/player';
import {
  defaultAudioFrame,
  type AudioEvent,
  type AudioFrame,
  type BusId,
  type CarId,
  type PoliceAudioState,
  type SoundModule,
  type TrafficAudioVoice,
} from '../types';

const LN10_OVER_20 = Math.LN10 / 20;
const LIMITER_THRESHOLD = dbToGain(-1.5); // ~0.8414
const LIMITER_CEILING = 0.891; // -1.0 dBTP
const LOOKAHEAD_SAMPLES = 4;

const ALL_BUSES: readonly BusId[] = [
  'engine',
  'chassis',
  'impact',
  'world',
  'ambience',
  'ui',
  'radio',
];

/**
 * Pure-TS lookahead true-peak limiter:
 * 4-sample lookahead, 2x inter-sample Catmull-Rom peak detect, -1.5 dBFS threshold,
 * 1 ms attack / 60 ms release, hard clamp ±0.891 (-1.0 dBTP).
 */
export class TruePeakLimiter {
  private readonly bufL = new Float32Array(LOOKAHEAD_SAMPLES);
  private readonly bufR = new Float32Array(LOOKAHEAD_SAMPLES);
  private readonly peakRing = new Float32Array(LOOKAHEAD_SAMPLES);
  private idx = 0;

  // 4-sample history per channel for 2x Catmull-Rom midpoint peak estimate
  private l0 = 0;
  private l1 = 0;
  private l2 = 0;
  private r0 = 0;
  private r1 = 0;
  private r2 = 0;

  private gain = 1;
  private readonly atkCoeff: number;
  private readonly relCoeff: number;

  constructor(sampleRate: number) {
    // Fast attack within lookahead window (< 1 ms) and smooth 60 ms release
    this.atkCoeff = 1 - Math.exp(-4 / (0.001 * sampleRate));
    this.relCoeff = 1 - Math.exp(-1 / (0.06 * sampleRate));
  }

  reset(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.peakRing.fill(0);
    this.idx = 0;
    this.l0 = this.l1 = this.l2 = 0;
    this.r0 = this.r1 = this.r2 = 0;
    this.gain = 1;
  }

  processBlock(
    inL: Float32Array,
    inR: Float32Array,
    outL: Float32Array,
    outR: Float32Array,
  ): void {
    const n = inL.length;
    const bufL = this.bufL;
    const bufR = this.bufR;
    const peakRing = this.peakRing;
    const atk = this.atkCoeff;
    const rel = this.relCoeff;

    for (let i = 0; i < n; i++) {
      const xL = Number.isFinite(inL[i]!) ? inL[i]! : 0;
      const xR = Number.isFinite(inR[i]!) ? inR[i]! : 0;

      // 2x inter-sample peak via 4-point Catmull-Rom midpoint between x1 and x2
      const midL = (-this.l0 + 9 * this.l1 + 9 * this.l2 - xL) * 0.0625;
      const midR = (-this.r0 + 9 * this.r1 + 9 * this.r2 - xR) * 0.0625;
      this.l0 = this.l1;
      this.l1 = this.l2;
      this.l2 = xL;
      this.r0 = this.r1;
      this.r1 = this.r2;
      this.r2 = xR;

      const absL = Math.abs(xL);
      const absR = Math.abs(xR);
      const absMidL = Math.abs(midL);
      const absMidR = Math.abs(midR);
      let samplePeak = absL > absR ? absL : absR;
      if (absMidL > samplePeak) samplePeak = absMidL;
      if (absMidR > samplePeak) samplePeak = absMidR;

      // Read delayed sample (4 samples ago) before overwriting slot
      const slot = this.idx;
      const delL = bufL[slot]!;
      const delR = bufR[slot]!;

      bufL[slot] = xL;
      bufR[slot] = xR;
      peakRing[slot] = samplePeak;
      this.idx = (slot + 1) & 3;

      // Lookahead window max peak across all 4 slots
      let winPeak = peakRing[0]!;
      if (peakRing[1]! > winPeak) winPeak = peakRing[1]!;
      if (peakRing[2]! > winPeak) winPeak = peakRing[2]!;
      if (peakRing[3]! > winPeak) winPeak = peakRing[3]!;

      const targetGain = winPeak > LIMITER_THRESHOLD ? LIMITER_THRESHOLD / winPeak : 1;
      if (targetGain < this.gain) {
        // Immediate catch if lookahead peak would breach ceiling, otherwise smooth fast attack
        const nextGain = this.gain + (targetGain - this.gain) * atk;
        const maxSafe = winPeak > 1e-6 ? LIMITER_CEILING / winPeak : 1;
        this.gain = nextGain < maxSafe ? nextGain : maxSafe;
      } else {
        this.gain += (targetGain - this.gain) * rel;
      }

      const g = this.gain;
      outL[i] = clamp(delL * g, -LIMITER_CEILING, LIMITER_CEILING);
      outR[i] = clamp(delR * g, -LIMITER_CEILING, LIMITER_CEILING);
    }
  }
}

/**
 * Pure-TS dB sidechain ducker driving bus attenuations from ImpactBus, PoliceSiren,
 * UiCueBus, and high-speed aerodynamic wind.
 */
export class SidechainDucker {
  private readonly impactDetect: EnvelopeFollower;
  private readonly uiDetect: EnvelopeFollower;

  // Individual ducking envelopes (in positive dB of reduction)
  private readonly impactToEngine: EnvelopeFollower;
  private readonly impactToAmbience: EnvelopeFollower;
  private readonly impactToRadio: EnvelopeFollower;

  private readonly sirenToRadio: EnvelopeFollower;
  private readonly sirenToAmbience: EnvelopeFollower;

  private readonly uiToRadio: EnvelopeFollower;
  private readonly uiToEngine: EnvelopeFollower;

  private readonly speedToAmbience: EnvelopeFollower;

  // Scratch output gains per sample (updated in-place, zero allocation)
  engineGain = 1;
  ambienceGain = 1;
  radioGain = 1;

  constructor(sampleRate: number) {
    this.impactDetect = new EnvelopeFollower(sampleRate, 0.002, 0.04);
    this.uiDetect = new EnvelopeFollower(sampleRate, 0.005, 0.05);

    this.impactToEngine = new EnvelopeFollower(sampleRate, 0.01, 0.28);
    this.impactToAmbience = new EnvelopeFollower(sampleRate, 0.01, 0.28);
    this.impactToRadio = new EnvelopeFollower(sampleRate, 0.015, 0.6);

    this.sirenToRadio = new EnvelopeFollower(sampleRate, 0.08, 0.5);
    this.sirenToAmbience = new EnvelopeFollower(sampleRate, 0.08, 0.5);

    this.uiToRadio = new EnvelopeFollower(sampleRate, 0.03, 0.35);
    this.uiToEngine = new EnvelopeFollower(sampleRate, 0.03, 0.35);

    this.speedToAmbience = new EnvelopeFollower(sampleRate, 0.15, 0.4);
  }

  reset(): void {
    this.impactDetect.reset();
    this.uiDetect.reset();
    this.impactToEngine.reset();
    this.impactToAmbience.reset();
    this.impactToRadio.reset();
    this.sirenToRadio.reset();
    this.sirenToAmbience.reset();
    this.uiToRadio.reset();
    this.uiToEngine.reset();
    this.speedToAmbience.reset();
    this.engineGain = 1;
    this.ambienceGain = 1;
    this.radioGain = 1;
  }

  step(impactAbs: number, uiAbs: number, sirenProx: number, speedMps: number): void {
    const impEnv = this.impactDetect.step(impactAbs);
    const uiEnv = this.uiDetect.step(uiAbs);

    // ImpactBus > -12 dBFS (0.2512) triggers -4 / -8 / -10 dB duck
    const impActive = impEnv > 0.2512 ? 1 : 0;
    const dImpEng = this.impactToEngine.step(impActive * 4.0);
    const dImpAmb = this.impactToAmbience.step(impActive * 8.0);
    const dImpRad = this.impactToRadio.step(impActive * 10.0);

    // PoliceSiren proximity > 0.5 triggers -6 / -4 dB duck
    const sirenActive = sirenProx > 0.5 ? 1 : 0;
    const dSirRad = this.sirenToRadio.step(sirenActive * 6.0);
    const dSirAmb = this.sirenToAmbience.step(sirenActive * 4.0);

    // UiCueBus active (> -36 dBFS ~ 0.0158) triggers -6 / -2.5 dB duck
    const uiActive = uiEnv > 0.0158 ? 1 : 0;
    const dUiRad = this.uiToRadio.step(uiActive * 6.0);
    const dUiEng = this.uiToEngine.step(uiActive * 2.5);

    // Speed > 35 m/s fades AmbienceBus down to -14 dB by 90 m/s
    const speedNorm = clamp01((speedMps - 35) / 55);
    const dSpdAmb = this.speedToAmbience.step(speedNorm * 14.0);

    const engDuckDb = Math.min(24, dImpEng + dUiEng);
    const ambDuckDb = Math.min(24, dImpAmb + dSirAmb + dSpdAmb);
    const radDuckDb = Math.min(24, dImpRad + dSirRad + dUiRad);

    this.engineGain = engDuckDb > 1e-4 ? Math.exp(-engDuckDb * LN10_OVER_20) : 1;
    this.ambienceGain = ambDuckDb > 1e-4 ? Math.exp(-ambDuckDb * LN10_OVER_20) : 1;
    this.radioGain = radDuckDb > 1e-4 ? Math.exp(-radDuckDb * LN10_OVER_20) : 1;
  }
}

/**
 * Unified 7-bus pure-TS SoundGraph running identically in AudioWorkletNode and OfflineRenderer.
 * Zero steady-state allocations per render quantum.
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
  private readonly pendingInject: Record<BusId, { left: Float32Array; right: Float32Array; dirty: boolean }>;
  private readonly modules: SoundModule[] = [];

  // Pre-allocated scratch buffers
  private revSendL: Float32Array;
  private revSendR: Float32Array;
  private revWetL: Float32Array;
  private revWetR: Float32Array;
  private cabInL: Float32Array;
  private cabInR: Float32Array;
  private cabOutL: Float32Array;
  private cabOutR: Float32Array;
  private mixL: Float32Array;
  private mixR: Float32Array;

  // Cockpit exterior isolation & firewall filters
  private readonly cockpitLpL: SmoothedBiquad;
  private readonly cockpitLpR: SmoothedBiquad;
  private readonly firewallBassL: SmoothedBiquad;
  private readonly firewallBassR: SmoothedBiquad;

  // Camera & environment smoothing
  private readonly camSmoothCoeff: number;
  private readonly photoSmoothCoeff: number;
  private cockpitMix = 0;
  private targetCockpitMix = 0;
  private photoDim = 1;
  private targetPhotoDim = 1;
  private tunnelAmbGain = 1;
  private targetTunnelAmbGain = 1;

  private carId: CarId = 'gt3';
  private openTop = false;
  private frame: AudioFrame = defaultAudioFrame();
  private sirenProximity = 0;
  private bufferSize: number;

  constructor(sampleRate = 48_000, initialBlockSize = 128) {
    this.sampleRate = sampleRate;
    this.bufferSize = initialBlockSize;

    this.samples = new SamplePlayer(sampleRate);
    this.reverb = new SpaceReverb(sampleRate);
    this.cabin = new CabinResonator(sampleRate);
    this.ducker = new SidechainDucker(sampleRate);
    this.limiter = new TruePeakLimiter(sampleRate);

    this.buses = {} as Record<BusId, { left: Float32Array; right: Float32Array }>;
    this.pendingInject = {} as Record<BusId, { left: Float32Array; right: Float32Array; dirty: boolean }>;
    for (const id of ALL_BUSES) {
      this.buses[id] = {
        left: new Float32Array(initialBlockSize),
        right: new Float32Array(initialBlockSize),
      };
      this.pendingInject[id] = {
        left: new Float32Array(initialBlockSize),
        right: new Float32Array(initialBlockSize),
        dirty: false,
      };
    }

    this.revSendL = new Float32Array(initialBlockSize);
    this.revSendR = new Float32Array(initialBlockSize);
    this.revWetL = new Float32Array(initialBlockSize);
    this.revWetR = new Float32Array(initialBlockSize);
    this.cabInL = new Float32Array(initialBlockSize);
    this.cabInR = new Float32Array(initialBlockSize);
    this.cabOutL = new Float32Array(initialBlockSize);
    this.cabOutR = new Float32Array(initialBlockSize);
    this.mixL = new Float32Array(initialBlockSize);
    this.mixR = new Float32Array(initialBlockSize);

    this.cockpitLpL = new SmoothedBiquad('lowpass', sampleRate, 1_600, 0.7071, 0, 0.02);
    this.cockpitLpR = new SmoothedBiquad('lowpass', sampleRate, 1_600, 0.7071, 0, 0.02);
    this.firewallBassL = new SmoothedBiquad('peaking', sampleRate, 100, 0.9, 4.0, 0.02);
    this.firewallBassR = new SmoothedBiquad('peaking', sampleRate, 100, 0.9, 4.0, 0.02);

    this.camSmoothCoeff = 1 - Math.exp(-3 / (0.06 * sampleRate)); // 60 ms camera crossfade
    this.photoSmoothCoeff = 1 - Math.exp(-3 / (0.05 * sampleRate)); // 50 ms photo dim
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufferSize) return;
    this.bufferSize = n;
    for (const id of ALL_BUSES) {
      this.buses[id].left = new Float32Array(n);
      this.buses[id].right = new Float32Array(n);
      this.pendingInject[id].left = new Float32Array(n);
      this.pendingInject[id].right = new Float32Array(n);
      this.pendingInject[id].dirty = false;
    }
    this.revSendL = new Float32Array(n);
    this.revSendR = new Float32Array(n);
    this.revWetL = new Float32Array(n);
    this.revWetR = new Float32Array(n);
    this.cabInL = new Float32Array(n);
    this.cabInR = new Float32Array(n);
    this.cabOutL = new Float32Array(n);
    this.cabOutR = new Float32Array(n);
    this.mixL = new Float32Array(n);
    this.mixR = new Float32Array(n);
  }

  registerModule(mod: SoundModule): void {
    this.modules.push(mod);
    mod.setCar?.(this.carId);
    mod.setFrame?.(this.frame);
  }

  setCar(id: CarId): void {
    if (this.carId !== id) {
      this.samples.unloadCar(this.carId);
    }
    this.carId = id;
    this.openTop = id === 'vanquish';
    this.cabin.setOpenTop(this.openTop);
    const lpHz = this.openTop ? 5_800 : 1_600;
    this.cockpitLpL.setTarget(lpHz, 0.7071);
    this.cockpitLpR.setTarget(lpHz, 0.7071);
    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.setCar?.(id);
    }
  }

  getCar(): CarId {
    return this.carId;
  }

  setFrame(frame: AudioFrame): void {
    this.frame = frame;
    this.listenerTracker.update(frame.camera.pos, frame.dt, frame.camera.cut, frame.camera.carVel);
    this.reverb.setEnvironment(frame.env.walls, frame.env.bridge, frame.env.tunnel, frame.camera.cut);

    const isCockpit = frame.camera.view === 'cockpit';
    const isPhoto = frame.camera.view === 'photo';
    this.targetCockpitMix = isCockpit ? (this.openTop ? 0.35 : 1.0) : 0;
    this.targetPhotoDim = isPhoto ? 0 : 1;
    // Tunnel ducks exterior ambience up to -18 dB
    this.targetTunnelAmbGain = dbToGain(-18 * clamp01(frame.env.tunnel));

    if (frame.camera.cut) {
      this.cockpitMix = this.targetCockpitMix;
      this.photoDim = this.targetPhotoDim;
      this.tunnelAmbGain = this.targetTunnelAmbGain;
    }

    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.setFrame?.(frame);
    }
  }

  setTraffic(voices: readonly TrafficAudioVoice[]): void {
    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.setTraffic?.(voices);
    }
  }

  setPolice(state: PoliceAudioState): void {
    // Compute nearest active siren proximity (0..1) for sidechain ducking
    let maxProx = 0;
    const camPos = this.frame.camera.pos;
    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i]!;
      if (u.siren === 'off') continue;
      const d = Math.hypot(u.pos[0] - camPos[0], u.pos[1] - camPos[1], u.pos[2] - camPos[2]);
      const prox = 1 / (1 + Math.pow(d / 22, 1.35));
      if (prox > maxProx) maxProx = prox;
    }
    this.sirenProximity = maxProx;

    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.setPolice?.(state);
    }
  }

  setSirenProximity(proximity: number): void {
    this.sirenProximity = clamp01(proximity);
  }

  handleEvent(event: AudioEvent): void {
    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.handleEvent?.(event);
    }
  }

  /** Inject stereo signal directly into a bus for the next render quantum (zero-allocation copy). */
  injectBus(bus: BusId, left: Float32Array, right: Float32Array): void {
    const n = left.length;
    this.ensureCapacity(n);
    const slot = this.pendingInject[bus];
    if (!slot.dirty) {
      slot.left.fill(0, 0, n);
      slot.right.fill(0, 0, n);
      slot.dirty = true;
    }
    for (let i = 0; i < n; i++) {
      slot.left[i] = slot.left[i]! + left[i]!;
      slot.right[i] = slot.right[i]! + right[i]!;
    }
  }

  reset(): void {
    this.samples.stopAll();
    this.reverb.reset();
    this.cabin.reset();
    this.ducker.reset();
    this.limiter.reset();
    this.cockpitLpL.reset();
    this.cockpitLpR.reset();
    this.firewallBassL.reset();
    this.firewallBassR.reset();
    this.listenerTracker.reset();
  }

  /**
   * Render one audio quantum (`outL.length` samples, typically 128) through the full
   * 7-bus signal path, environmental & cabin reverb, sidechain ducker, and true-peak limiter.
   */
  render(
    outL: Float32Array,
    outR: Float32Array,
    radioInL?: Float32Array,
    radioInR?: Float32Array,
  ): void {
    const n = outL.length;
    this.ensureCapacity(n);

    // 1. Clear all 7 buses and consume any pending injected test/external buffers
    for (let b = 0; b < ALL_BUSES.length; b++) {
      const id = ALL_BUSES[b]!;
      const bus = this.buses[id];
      const inj = this.pendingInject[id];
      if (inj.dirty) {
        for (let i = 0; i < n; i++) {
          bus.left[i] = inj.left[i]!;
          bus.right[i] = inj.right[i]!;
        }
        inj.dirty = false;
      } else {
        bus.left.fill(0, 0, n);
        bus.right.fill(0, 0, n);
      }
    }

    // 2. Mix worklet input 0 (Radio Audio) into RadioBus
    if (radioInL && radioInR) {
      const radL = this.buses.radio.left;
      const radR = this.buses.radio.right;
      const rLen = Math.min(n, radioInL.length, radioInR.length);
      for (let i = 0; i < rLen; i++) {
        radL[i] = radL[i]! + radioInL[i]!;
        radR[i] = radR[i]! + radioInR[i]!;
      }
    }

    // 3. Render SamplePlayer (32-voice pool) and registered DSP modules into the 7 buses
    this.samples.renderAll(this.buses, n);
    for (let i = 0; i < this.modules.length; i++) {
      this.modules[i]!.render(this.buses, this.frame, n);
    }

    // 4. Build reverb send (engine + chassis + impact + world) and cabin resonator feed
    const engL = this.buses.engine.left;
    const engR = this.buses.engine.right;
    const chaL = this.buses.chassis.left;
    const chaR = this.buses.chassis.right;
    const impL = this.buses.impact.left;
    const impR = this.buses.impact.right;
    const wrdL = this.buses.world.left;
    const wrdR = this.buses.world.right;
    const ambL = this.buses.ambience.left;
    const ambR = this.buses.ambience.right;
    const uiL = this.buses.ui.left;
    const uiR = this.buses.ui.right;
    const radL = this.buses.radio.left;
    const radR = this.buses.radio.right;

    const revSendL = this.revSendL;
    const revSendR = this.revSendR;
    const cabInL = this.cabInL;
    const cabInR = this.cabInR;
    const isCockpitActive = this.cockpitMix > 1e-4 || this.targetCockpitMix > 1e-4;

    for (let i = 0; i < n; i++) {
      revSendL[i] = engL[i]! + chaL[i]! * 0.5 + impL[i]! * 0.8 + wrdL[i]! * 0.9;
      revSendR[i] = engR[i]! + chaR[i]! * 0.5 + impR[i]! * 0.8 + wrdR[i]! * 0.9;
      if (isCockpitActive) {
        cabInL[i] = engL[i]! * 0.7 + chaL[i]! * 0.5;
        cabInR[i] = engR[i]! * 0.7 + chaR[i]! * 0.5;
      }
    }

    // 5. Run environmental reverb (subarray views only when n < bufferSize — avoids alloc when n === 128)
    const revInL = n === this.bufferSize ? revSendL : revSendL.subarray(0, n);
    const revInR = n === this.bufferSize ? revSendR : revSendR.subarray(0, n);
    const revOutL = n === this.bufferSize ? this.revWetL : this.revWetL.subarray(0, n);
    const revOutR = n === this.bufferSize ? this.revWetR : this.revWetR.subarray(0, n);
    this.reverb.processBlock(revInL, revInR, revOutL, revOutR, false);

    if (isCockpitActive) {
      const cInL = n === this.bufferSize ? cabInL : cabInL.subarray(0, n);
      const cInR = n === this.bufferSize ? cabInR : cabInR.subarray(0, n);
      const cOutL = n === this.bufferSize ? this.cabOutL : this.cabOutL.subarray(0, n);
      const cOutR = n === this.bufferSize ? this.cabOutR : this.cabOutR.subarray(0, n);
      this.cabin.processBlock(cInL, cInR, cOutL, cOutR, false);
    }

    // 6. Sidechain ducking + camera/cabin isolation + 7-bus sum into MixBus
    const ducker = this.ducker;
    const speed = this.frame.chassis.speed;
    const sirenProx = this.sirenProximity;
    const camC = this.camSmoothCoeff;
    const photoC = this.photoSmoothCoeff;
    const mixL = this.mixL;
    const mixR = this.mixR;
    const cabOutL = this.cabOutL;
    const cabOutR = this.cabOutR;
    const revWetL = this.revWetL;
    const revWetR = this.revWetR;
    const cockpitIsoGain = dbToGain(-9); // -9 dB exterior attenuation in closed cockpit

    for (let i = 0; i < n; i++) {
      const aImpL = Math.abs(impL[i]!);
      const aImpR = Math.abs(impR[i]!);
      const impactAbs = aImpL > aImpR ? aImpL : aImpR;

      const aUiL = Math.abs(uiL[i]!);
      const aUiR = Math.abs(uiR[i]!);
      const uiAbs = aUiL > aUiR ? aUiL : aUiR;

      ducker.step(impactAbs, uiAbs, sirenProx, speed);

      this.cockpitMix += (this.targetCockpitMix - this.cockpitMix) * camC;
      this.photoDim += (this.targetPhotoDim - this.photoDim) * photoC;
      this.tunnelAmbGain += (this.targetTunnelAmbGain - this.tunnelAmbGain) * camC;

      const dyn = this.photoDim;
      const gEng = ducker.engineGain * dyn;
      const gAmb = ducker.ambienceGain * this.tunnelAmbGain * lerp(0.5, 1.0, dyn);
      const gRad = ducker.radioGain;

      // Exterior world + engine + reverb
      let extL =
        engL[i]! * gEng +
        (chaL[i]! + impL[i]! + wrdL[i]! + revWetL[i]!) * dyn +
        ambL[i]! * gAmb;
      let extR =
        engR[i]! * gEng +
        (chaR[i]! + impR[i]! + wrdR[i]! + revWetR[i]!) * dyn +
        ambR[i]! * gAmb;

      if (isCockpitActive) {
        const cm = this.cockpitMix;
        const isoL = this.cockpitLpL.run(extL) * cockpitIsoGain;
        const isoR = this.cockpitLpR.run(extR) * cockpitIsoGain;
        const fwL = this.firewallBassL.run(engL[i]! * gEng) * 0.35;
        const fwR = this.firewallBassR.run(engR[i]! * gEng) * 0.35;
        extL = lerp(extL, isoL + fwL + cabOutL[i]! * dyn, cm);
        extR = lerp(extR, isoR + fwR + cabOutR[i]! * dyn, cm);
      }

      // UiCueBus is always dry (bypasses reverb and cabin filter); RadioBus joins post-ducker
      mixL[i] = extL + uiL[i]! + radL[i]! * gRad;
      mixR[i] = extR + uiR[i]! + radR[i]! * gRad;
    }

    // 7. True-Peak Limiter (-1.0 dBTP ceiling <= 0.891)
    const limInL = n === this.bufferSize ? mixL : mixL.subarray(0, n);
    const limInR = n === this.bufferSize ? mixR : mixR.subarray(0, n);
    this.limiter.processBlock(limInL, limInR, outL, outR);
  }
}
