/**
 * Chassis, tyres, road surface, rumble strip, bridge joints, wind, wipers,
 * brakes, metal scrape, blown tyre flap, and radiator steam DSP.
 * Block-processed with pre-allocated Float32Arrays for zero steady-state allocations.
 */

import { carById } from '../../car/catalog';
import { isSubnormalNumber, SmoothedBiquad } from '../dsp/primitives';
import type { PlaySampleOptions, SamplePlayer } from '../samples/player';
import type { AudioEvent, AudioFrame, BusBuffers, CarId, SoundModule } from '../types';

/** Spacing of milled edge-line rumble grooves in metres (matches src/car/physics.ts). */
export const RUMBLE_GROOVE_M = 0.32;
/** Spacing of bridge deck expansion joints in metres. */
export const BRIDGE_JOINT_SPACING_M = 25;

const TWO_PI = Math.PI * 2;
const SPIKE_FLAP_DURATION_S = 12;

// Float64Array state indices (zero HeapNumber boxing)
const C_SPEED = 0, C_SLIP = 1, C_OFFROAD = 2, C_SCRAPE = 3, C_WET = 4, C_BRAKE = 5;
const C_RAD = 6, C_TUNNEL = 7, C_COCKPIT = 8, C_HOOD = 9, C_BUMPER = 10, C_WHEEL = 11;
const C_WHEELSIDE = 12, C_RUMBLE_LVL = 13, C_RUMBLE_SIDE = 14, C_GROOVE_PH = 15;
const C_BRIDGE_DIST = 16, C_JOINT_COOL = 17, C_REAR_DELAY = 18, C_JOINT_ENV = 19;
const C_JOINT_PH1 = 20, C_JOINT_PH2 = 21, C_JOINT_NOISE = 22, C_SQUEAL_PH1 = 23;
const C_SQUEAL_PH2 = 24, C_SQUEAL_DRIFT = 25, C_SQUEAL_WOB = 26, C_BROWN_L = 27;
const C_BROWN_R = 28, C_GRAV_HIT_L = 29, C_GRAV_HIT_R = 30, C_WIND_GUST = 31;
const C_WIPER_PH = 32, C_WIPER_ON = 33, C_BRAKE_PH = 34, C_FLAP_PH = 35;
const C_FLAP_ENV = 36, C_FLAP_TONE = 37, C_SPIKE_HISS = 38, C_SPIKE_POP = 39;
const C_SPIKE_TIMER = 40, C_PUDDLE_TMR = 41, C_PUDDLE_ENV = 42, C_PUDDLE_ATK = 43;
const C_WHEEL_R = 44, C_WHEELBASE = 45, C_ASPHALT_PH = 46, C_SCRAPE_CHAT = 47;
const C_STEAM_MOD = 48, C_PREV_RUM = 49, C_SQ_P1 = 50, C_SQ_P2 = 51, C_STATE_LEN = 52;

interface MutablePlayOpts {
  bus: 'chassis' | 'impact'; gain: number; rate: number; pan: number; loop: boolean; priority: number;
}

export class ChassisDsp implements SoundModule {
  private readonly samples?: SamplePlayer;
  private rngA = 0x6b8b4567 | 1;
  private rngB = 0x327b23c6 | 1;
  private readonly st = new Float64Array(C_STATE_LEN);
  private readonly fScratch = new Float64Array(4);

  private readonly roadSubL: SmoothedBiquad; private readonly roadSubR: SmoothedBiquad;
  private readonly cavityL: SmoothedBiquad; private readonly cavityR: SmoothedBiquad;
  private readonly grainL: SmoothedBiquad; private readonly grainR: SmoothedBiquad;
  private readonly wetSprayL: SmoothedBiquad; private readonly wetSprayR: SmoothedBiquad;
  private readonly wetFizzL: SmoothedBiquad; private readonly wetFizzR: SmoothedBiquad;
  private readonly scrubBp: SmoothedBiquad; private readonly squealBp1: SmoothedBiquad;
  private readonly squealBp2: SmoothedBiquad; private readonly gravelBedL: SmoothedBiquad;
  private readonly gravelBedR: SmoothedBiquad; private readonly gravelPingL: SmoothedBiquad;
  private readonly gravelPingR: SmoothedBiquad; private readonly rumbleLp: SmoothedBiquad;
  private readonly windLowL: SmoothedBiquad; private readonly windLowR: SmoothedBiquad;
  private readonly windHighL: SmoothedBiquad; private readonly windHighR: SmoothedBiquad;
  private readonly wiperBp: SmoothedBiquad; private readonly brakeBp: SmoothedBiquad;
  private readonly scrapeBp1: SmoothedBiquad; private readonly scrapeBp2: SmoothedBiquad;
  private readonly steamBp: SmoothedBiquad; private readonly puddleBp: SmoothedBiquad;
  private readonly hissHp: SmoothedBiquad; private readonly flapLp: SmoothedBiquad;
  private readonly allFilters: readonly SmoothedBiquad[];

  private bufSize = 0;
  private noiseBufA!: Float32Array; private noiseBufB!: Float32Array;
  private brownBufL!: Float32Array; private brownBufR!: Float32Array;
  private grainInL!: Float32Array; private grainInR!: Float32Array;
  private tmp1!: Float32Array; private tmp2!: Float32Array;
  private tmp3!: Float32Array; private tmp4!: Float32Array;
  private tyreLBuf!: Float32Array; private tyreRBuf!: Float32Array;
  private auxMono!: Float32Array;

  private squealHandle = -1; private windHandle = -1; private gravelHandle = -1;
  private dryRollHandle = -1; private wetRollHandle = -1; private lastDecodedBytes = -1;
  private hasSquealSample = false; private hasWindSample = false; private hasGravelSample = false;
  private hasDryRollSample = false; private hasWetRollSample = false; private hasPuddleSample = false;
  private hasWiperSample = false; private hasBridgeJointSample = false;

  private readonly playOptsLoop: MutablePlayOpts;
  private readonly playOptsOneShot: MutablePlayOpts;

  private openTop = false;
  private prevBridge = false;
  private prevBridgeJoint = false;

  private readonly invSr: number;
  private readonly jointDecay: number;
  private readonly jointNoiseDecay: number;
  private readonly puddleDecay: number;
  private readonly puddleAtkStep: number;
  private readonly gravDecay: number;
  private readonly popDecay: number;
  private readonly hissDecay: number;
  private readonly flapDecay: number;

  constructor(sampleRate: number, samples?: SamplePlayer, initialBlockSize = 128) {
    this.samples = samples;
    this.invSr = 1 / sampleRate;
    this.jointDecay = Math.exp(-1 / (0.034 * sampleRate));
    this.jointNoiseDecay = Math.exp(-1 / (0.011 * sampleRate));
    this.puddleDecay = Math.exp(-1 / (0.14 * sampleRate));
    this.puddleAtkStep = 1 / (0.016 * sampleRate);
    this.gravDecay = Math.exp(-1 / (0.0055 * sampleRate));
    this.popDecay = Math.exp(-1 / (0.015 * sampleRate));
    this.hissDecay = Math.exp(-1 / (0.75 * sampleRate));
    this.flapDecay = Math.exp(-1 / (0.018 * sampleRate));

    this.st[C_WHEEL_R] = 0.35;
    this.st[C_WHEELBASE] = 2.63;
    this.st[C_PUDDLE_TMR] = 1.4;
    this.st[C_JOINT_COOL] = 1;

    const mk = (k: 'lowpass' | 'highpass' | 'bandpass', f: number, q: number, sm = 0.02): SmoothedBiquad =>
      new SmoothedBiquad(k, sampleRate, f, q, 0, sm);

    this.roadSubL = mk('lowpass', 145, 0.75); this.roadSubR = mk('lowpass', 152, 0.75);
    this.cavityL = mk('bandpass', 215, 2.6); this.cavityR = mk('bandpass', 228, 2.6);
    this.grainL = mk('bandpass', 620, 1.1); this.grainR = mk('bandpass', 690, 1.1);
    this.wetSprayL = mk('bandpass', 2600, 1.25); this.wetSprayR = mk('bandpass', 3000, 1.25);
    this.wetFizzL = mk('bandpass', 4050, 1.6); this.wetFizzR = mk('bandpass', 4450, 1.6);
    this.scrubBp = mk('bandpass', 880, 1.5); this.squealBp1 = mk('bandpass', 920, 5.5);
    this.squealBp2 = mk('bandpass', 1540, 6.5); this.gravelBedL = mk('bandpass', 620, 0.95);
    this.gravelBedR = mk('bandpass', 780, 0.95); this.gravelPingL = mk('bandpass', 2250, 2.8);
    this.gravelPingR = mk('bandpass', 3350, 3.1); this.rumbleLp = mk('lowpass', 235, 0.85, 0.01);
    this.windLowL = mk('bandpass', 320, 0.65); this.windLowR = mk('bandpass', 355, 0.65);
    this.windHighL = mk('bandpass', 1100, 0.85); this.windHighR = mk('bandpass', 1240, 0.85);
    this.wiperBp = mk('bandpass', 640, 1.8); this.brakeBp = mk('bandpass', 2400, 1.6);
    this.scrapeBp1 = mk('bandpass', 1180, 2.2); this.scrapeBp2 = mk('bandpass', 3250, 2.8);
    this.steamBp = mk('bandpass', 3400, 1.4); this.puddleBp = mk('bandpass', 1550, 1.0);
    this.hissHp = mk('bandpass', 4200, 1.1); this.flapLp = mk('lowpass', 540, 0.9);
    this.allFilters = [
      this.roadSubL, this.roadSubR, this.cavityL, this.cavityR, this.grainL, this.grainR,
      this.wetSprayL, this.wetSprayR, this.wetFizzL, this.wetFizzR, this.scrubBp, this.squealBp1,
      this.squealBp2, this.gravelBedL, this.gravelBedR, this.gravelPingL, this.gravelPingR,
      this.rumbleLp, this.windLowL, this.windLowR, this.windHighL, this.windHighR, this.wiperBp,
      this.brakeBp, this.scrapeBp1, this.scrapeBp2, this.steamBp, this.puddleBp, this.hissHp, this.flapLp,
    ];

    this.playOptsLoop = { bus: 'chassis', gain: 0, rate: 1, pan: 0, loop: true, priority: 60 };
    this.playOptsOneShot = { bus: 'chassis', gain: 0.35, rate: 1, pan: 0, loop: false, priority: 90 };
    this.ensureCapacity(initialBlockSize);
    this.setCar('gt3');
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufSize) return;
    this.bufSize = n;
    this.noiseBufA = new Float32Array(n); this.noiseBufB = new Float32Array(n);
    this.brownBufL = new Float32Array(n); this.brownBufR = new Float32Array(n);
    this.grainInL = new Float32Array(n); this.grainInR = new Float32Array(n);
    this.tmp1 = new Float32Array(n); this.tmp2 = new Float32Array(n);
    this.tmp3 = new Float32Array(n); this.tmp4 = new Float32Array(n);
    this.tyreLBuf = new Float32Array(n); this.tyreRBuf = new Float32Array(n);
    this.auxMono = new Float32Array(n);
  }

  setCar(id: CarId): void {
    this.openTop = id === 'vanquish';
    const spec = carById(id).spec;
    this.st[C_WHEEL_R] = spec.wheelRadius > 0.15 ? spec.wheelRadius : 0.35;
    this.st[C_WHEELBASE] = spec.wheelbase > 1.5 ? spec.wheelbase : 2.65;
  }

  setFrame(_frame: AudioFrame): void {}

  handleEvent(event: AudioEvent): void {
    if (event.type === 'spikeHit') {
      this.st[C_SPIKE_POP] = 1.0;
      this.st[C_SPIKE_HISS] = 1.0;
      this.st[C_SPIKE_TIMER] = SPIKE_FLAP_DURATION_S;
      if (this.samples?.hasSample('spike_puncture')) {
        this.playOptsOneShot.bus = 'impact';
        this.playOptsOneShot.gain = 0.55;
        this.playOptsOneShot.rate = 1;
        this.playOptsOneShot.pan = 0;
        this.samples.play('spike_puncture', this.playOptsOneShot as PlaySampleOptions);
      }
    }
  }

  reset(): void {
    const r = this.st[C_WHEEL_R]!, wb = this.st[C_WHEELBASE]!;
    this.st.fill(0);
    this.st[C_WHEEL_R] = r; this.st[C_WHEELBASE] = wb;
    this.st[C_PUDDLE_TMR] = 1.4; this.st[C_JOINT_COOL] = 1;
    this.prevBridge = false; this.prevBridgeJoint = false;
    this.stopLoops();
    for (let i = 0; i < this.allFilters.length; i++) this.allFilters[i]!.reset();
  }

  private stopLoops(): void {
    if (!this.samples) return;
    if (this.squealHandle >= 64) this.samples.stopVoice(this.squealHandle, false);
    if (this.windHandle >= 64) this.samples.stopVoice(this.windHandle, false);
    if (this.gravelHandle >= 64) this.samples.stopVoice(this.gravelHandle, false);
    if (this.dryRollHandle >= 64) this.samples.stopVoice(this.dryRollHandle, false);
    if (this.wetRollHandle >= 64) this.samples.stopVoice(this.wetRollHandle, false);
    this.squealHandle = -1; this.windHandle = -1; this.gravelHandle = -1;
    this.dryRollHandle = -1; this.wetRollHandle = -1;
  }

  private syncSamples(): void {
    if (!this.samples) return;
    const bytes = this.samples.getDecodedBytes();
    if (bytes === this.lastDecodedBytes) return;
    this.lastDecodedBytes = bytes;
    this.hasSquealSample = this.samples.hasSample('tyre_squeal');
    this.hasWindSample = this.samples.hasSample('wind_ext');
    this.hasGravelSample = this.samples.hasSample('gravel_loop');
    this.hasDryRollSample = this.samples.hasSample('tyre_roll_dry');
    this.hasWetRollSample = this.samples.hasSample('tyre_roll_wet');
    this.hasPuddleSample = this.samples.hasSample('puddle_splash');
    this.hasWiperSample = this.samples.hasSample('wiper_swish');
    this.hasBridgeJointSample = this.samples.hasSample('bridge_joint');
  }

  private updateLoopVoice(handle: number, id: string): number {
    if (!this.samples) return -1;
    const gain = this.fScratch[0]!;
    if (gain < 0.002) {
      if (handle >= 64) this.samples.stopVoice(handle, false);
      return -1;
    }
    if (handle >= 64 && this.samples.isPlaying(handle)) {
      this.samples.setVoiceParamsPanFrom(handle, this.fScratch, 0);
      return handle;
    }
    this.playOptsLoop.bus = 'chassis';
    this.playOptsLoop.gain = gain;
    this.playOptsLoop.rate = this.fScratch[1]!;
    this.playOptsLoop.pan = this.fScratch[2]!;
    return this.samples.play(id, this.playOptsLoop as PlaySampleOptions);
  }

  private triggerBridgeJoint(): void {
    const s = this.st;
    const speed = s[C_SPEED]!;
    const rawEnv = 0.45 + speed * 0.015;
    s[C_JOINT_ENV] = rawEnv < 0.35 ? 0.35 : rawEnv > 1 ? 1 : rawEnv;
    s[C_JOINT_NOISE] = 1.0; s[C_JOINT_PH1] = 0; s[C_JOINT_PH2] = 0; s[C_JOINT_COOL] = 0;
    const wb = s[C_WHEELBASE]!;
    const rd = speed > 2 ? wb / speed : 0;
    s[C_REAR_DELAY] = speed > 2 ? (rd < 0.03 ? 0.03 : rd > 0.45 ? 0.45 : rd) : 0;
    if (this.hasBridgeJointSample && this.samples) {
      const g = 0.18 + speed * 0.004;
      const r = 0.88 + speed * 0.005;
      this.playOptsOneShot.bus = 'chassis';
      this.playOptsOneShot.gain = g < 0.14 ? 0.14 : g > 0.36 ? 0.36 : g;
      this.playOptsOneShot.rate = r < 0.85 ? 0.85 : r > 1.25 ? 1.25 : r;
      this.playOptsOneShot.pan = 0;
      this.samples.play('bridge_joint', this.playOptsOneShot as PlaySampleOptions);
    }
  }

  hasSubnormalState(): boolean {
    const s = this.st;
    for (let i = 0; i < C_STATE_LEN; i++) if (isSubnormalNumber(s[i]!)) return true;
    for (let i = 0; i < this.allFilters.length; i++) if (this.allFilters[i]!.hasSubnormalState()) return true;
    return false;
  }

  private updateControlsAndNoise(frame: AudioFrame, count: number): void {
    const s = this.st;
    const fc = frame.chassis, fe = frame.engine, fnv = frame.env, fcam = frame.camera;
    const invSr = this.invSr, blockSec = count * invSr;
    const f = (frame as { _fData?: Float64Array })._fData;

    const rSpd = f ? f[7]! : fc.speed;
    const tgtSpeed = rSpd - rSpd === 0 ? (rSpd < 0 ? 0 : rSpd > 200 ? 200 : rSpd) : 0;
    const rSlp = f ? f[8]! : fc.slip;
    const tgtSlip = rSlp - rSlp === 0 ? (rSlp < 0 ? 0 : rSlp > 1 ? 1 : rSlp) : 0;
    const rOff = f ? f[9]! : fc.offroad;
    const tgtOffroad = rOff - rOff === 0 ? (rOff < 0 ? 0 : rOff > 1 ? 1 : rOff) : 0;
    const rScr = f ? f[10]! : fc.scrape;
    const tgtScrape = rScr - rScr === 0 ? (rScr < 0 ? 0 : rScr > 80 ? 80 : rScr) : 0;
    const rWet = f ? f[12]! : fc.wet;
    const tgtWet = rWet - rWet === 0 ? (rWet < 0 ? 0 : rWet > 1 ? 1 : rWet) : 0;
    const rBrk = f ? f[3]! : fe.brake;
    const tgtBrake = rBrk - rBrk === 0 ? (rBrk < 0 ? 0 : rBrk > 1 ? 1 : rBrk) : 0;
    const rRad = f ? f[11]! : fc.radiatorDamage;
    const tgtRad = rRad - rRad === 0 ? (rRad < 0 ? 0 : rRad > 1 ? 1 : rRad) : 0;
    const rTun = f ? f[14]! : fnv.tunnel;
    const tgtTunnel = rTun - rTun === 0 ? (rTun < 0 ? 0 : rTun > 1 ? 1 : rTun) : 0;
    const tgtCockpit = fcam.view === 'cockpit' ? 1 : 0;
    const tgtHood = fcam.view === 'hood' ? 1 : 0;
    const tgtBumper = fcam.view === 'bumper' ? 1 : 0;
    const tgtWheel = fcam.view === 'wheel' ? 1 : 0;
    const tgtWheelSide = fcam.wheelSide === -1 ? -1 : fcam.wheelSide === 1 ? 1 : 0;
    const tgtRain = fnv.conditions === 'rain' ? 1 : 0;

    const blkAlpha = 1 - Math.exp((-3 * blockSec) / 0.04);
    const rumAlpha = 1 - Math.exp((-3 * blockSec) / 0.015);
    const speed = s[C_SPEED]! + (tgtSpeed - s[C_SPEED]!) * blkAlpha;
    const slip = s[C_SLIP]! + (tgtSlip - s[C_SLIP]!) * blkAlpha;
    const offroad = s[C_OFFROAD]! + (tgtOffroad - s[C_OFFROAD]!) * blkAlpha;
    const scrape = s[C_SCRAPE]! + (tgtScrape - s[C_SCRAPE]!) * blkAlpha;
    const wet = s[C_WET]! + (tgtWet - s[C_WET]!) * blkAlpha;
    const brake = s[C_BRAKE]! + (tgtBrake - s[C_BRAKE]!) * blkAlpha;
    const rad = s[C_RAD]! + (tgtRad - s[C_RAD]!) * blkAlpha;
    const tunnel = s[C_TUNNEL]! + (tgtTunnel - s[C_TUNNEL]!) * blkAlpha;
    const cockpit = s[C_COCKPIT]! + (tgtCockpit - s[C_COCKPIT]!) * blkAlpha;
    const hood = s[C_HOOD]! + (tgtHood - s[C_HOOD]!) * blkAlpha;
    const bumper = s[C_BUMPER]! + (tgtBumper - s[C_BUMPER]!) * blkAlpha;
    const wheelView = s[C_WHEEL]! + (tgtWheel - s[C_WHEEL]!) * blkAlpha;
    const wheelSide = s[C_WHEELSIDE]! + (tgtWheelSide - s[C_WHEELSIDE]!) * blkAlpha;
    const wiperTarget = tgtRain * tgtCockpit * (1 - tgtTunnel) * (this.openTop ? 0.6 : 1);
    const wiperOn = s[C_WIPER_ON]! + (wiperTarget - s[C_WIPER_ON]!) * blkAlpha;
    const rSpdNorm = tgtSpeed / 5;
    const tgtRumbleLvl = fc.rumble !== 0 ? (rSpdNorm > 1 ? 1 : rSpdNorm) : 0;
    const tgtRumbleSide = fc.rumble !== 0 ? fc.rumble : s[C_RUMBLE_SIDE]!;
    s[C_PREV_RUM] = s[C_RUMBLE_LVL]!;
    const rumbleLvl = s[C_RUMBLE_LVL]! + (tgtRumbleLvl - s[C_RUMBLE_LVL]!) * rumAlpha;
    const rumbleSide = s[C_RUMBLE_SIDE]! + (tgtRumbleSide - s[C_RUMBLE_SIDE]!) * rumAlpha;

    s[C_SPEED] = speed > -1e-20 && speed < 1e-20 ? 0 : speed;
    s[C_SLIP] = slip > -1e-20 && slip < 1e-20 ? 0 : slip;
    s[C_OFFROAD] = offroad > -1e-20 && offroad < 1e-20 ? 0 : offroad;
    s[C_SCRAPE] = scrape > -1e-20 && scrape < 1e-20 ? 0 : scrape;
    s[C_WET] = wet > -1e-20 && wet < 1e-20 ? 0 : wet;
    s[C_BRAKE] = brake > -1e-20 && brake < 1e-20 ? 0 : brake;
    s[C_RAD] = rad > -1e-20 && rad < 1e-20 ? 0 : rad;
    s[C_TUNNEL] = tunnel > -1e-20 && tunnel < 1e-20 ? 0 : tunnel;
    s[C_COCKPIT] = cockpit > -1e-20 && cockpit < 1e-20 ? 0 : cockpit;
    s[C_HOOD] = hood > -1e-20 && hood < 1e-20 ? 0 : hood;
    s[C_BUMPER] = bumper > -1e-20 && bumper < 1e-20 ? 0 : bumper;
    s[C_WHEEL] = wheelView > -1e-20 && wheelView < 1e-20 ? 0 : wheelView;
    s[C_WHEELSIDE] = wheelSide > -1e-20 && wheelSide < 1e-20 ? 0 : wheelSide;
    s[C_WIPER_ON] = wiperOn > -1e-20 && wiperOn < 1e-20 ? 0 : wiperOn;
    s[C_RUMBLE_LVL] = rumbleLvl > -1e-20 && rumbleLvl < 1e-20 ? 0 : rumbleLvl;
    s[C_RUMBLE_SIDE] = rumbleSide > -1e-20 && rumbleSide < 1e-20 ? 0 : rumbleSide;

    // Bridge joint triggers (25 m spacing on bridge OR rising edge of chassis.bridgeJoint)
    s[C_JOINT_COOL] = s[C_JOINT_COOL]! + blockSec > 2 ? 2 : s[C_JOINT_COOL]! + blockSec;
    if (fnv.bridge && !this.prevBridge) s[C_BRIDGE_DIST] = BRIDGE_JOINT_SPACING_M * 0.65;
    else if (!fnv.bridge) s[C_BRIDGE_DIST] = 0;
    this.prevBridge = fnv.bridge;
    const jointEdge = fc.bridgeJoint && !this.prevBridgeJoint;
    this.prevBridgeJoint = fc.bridgeJoint;

    if (jointEdge && s[C_JOINT_COOL]! > 0.14 && tgtSpeed > 2) {
      this.triggerBridgeJoint();
      s[C_BRIDGE_DIST] = 0;
    } else if (fnv.bridge && tgtSpeed > 2) {
      s[C_BRIDGE_DIST] = s[C_BRIDGE_DIST]! + tgtSpeed * blockSec;
      if (s[C_BRIDGE_DIST]! >= BRIDGE_JOINT_SPACING_M) {
        s[C_BRIDGE_DIST] = s[C_BRIDGE_DIST]! - BRIDGE_JOINT_SPACING_M;
        if (s[C_JOINT_COOL]! > 0.14) this.triggerBridgeJoint();
      }
    }

    // Generate noise & brownian buffers in one tight loop
    const nBufA = this.noiseBufA, nBufB = this.noiseBufB;
    const brL = this.brownBufL, brR = this.brownBufR;
    const grInL = this.grainInL, grInR = this.grainInR;
    let rA = this.rngA, rB = this.rngB, bL = s[C_BROWN_L]!, bR = s[C_BROWN_R]!, aspPh = s[C_ASPHALT_PH]!;
    const aspStep = (18 + speed * 4.2) * invSr;
    for (let i = 0; i < count; i++) {
      rA ^= rA << 13; rA ^= rA >>> 17; rA ^= rA << 5;
      rB ^= rB << 13; rB ^= rB >>> 17; rB ^= rB << 5;
      const a = rA / 2147483648, b = rB / 2147483648;
      nBufA[i] = a; nBufB[i] = b;
      bL = bL * 0.992 + a * 0.085; bR = bR * 0.992 + b * 0.085;
      brL[i] = bL; brR[i] = bR;
      aspPh += aspStep; if (aspPh >= 1) aspPh -= 1;
      const gMod = 0.72 + 0.28 * Math.sin(aspPh * TWO_PI);
      grInL[i] = a * gMod; grInR[i] = b * gMod;
    }
    this.rngA = rA; this.rngB = rB;
    s[C_BROWN_L] = bL > -1e-20 && bL < 1e-20 ? 0 : bL;
    s[C_BROWN_R] = bR > -1e-20 && bR < 1e-20 ? 0 : bR;
    s[C_ASPHALT_PH] = aspPh;

    // Update SmoothedBiquad targets via Float64Array scratch (zero boxing)
    const fs = this.fScratch;
    const roadCut = 110 + (speed * 2.1 < 130 ? speed * 2.1 : 130) * (1 - cockpit * 0.25);
    fs[0] = roadCut; fs[1] = 0.78; this.roadSubL.setTargetFrom(fs, 0, false);
    fs[0] = roadCut * 1.05; this.roadSubR.setTargetFrom(fs, 0, false);

    const cavHz = 195 + (speed * 1.15 < 65 ? speed * 1.15 : 65);
    fs[0] = cavHz; fs[1] = 2.6; this.cavityL.setTargetFrom(fs, 0, false);
    fs[0] = cavHz * 1.06; this.cavityR.setTargetFrom(fs, 0, false);

    const grainHz = 480 + (speed * 11 < 650 ? speed * 11 : 650);
    fs[0] = grainHz; fs[1] = 1.15; this.grainL.setTargetFrom(fs, 0, false);
    fs[0] = grainHz * 1.11; this.grainR.setTargetFrom(fs, 0, false);

    const sprayHz = 2300 + (speed * 24 < 1300 ? speed * 24 : 1300);
    fs[0] = sprayHz; fs[1] = 1.25; this.wetSprayL.setTargetFrom(fs, 0, false);
    fs[0] = sprayHz * 1.12; this.wetSprayR.setTargetFrom(fs, 0, false);

    const fizzHz = 3800 + (speed * 18 < 1050 ? speed * 18 : 1050);
    fs[0] = fizzHz; fs[1] = 1.6; this.wetFizzL.setTargetFrom(fs, 0, false);
    fs[0] = fizzHz * 1.08; this.wetFizzR.setTargetFrom(fs, 0, false);

    const windLoHz = 210 + (speed * 7.5 < 540 ? speed * 7.5 : 540) * (1 - cockpit * (this.openTop ? 0.15 : 0.38));
    fs[0] = windLoHz; fs[1] = 0.65; this.windLowL.setTargetFrom(fs, 0, false);
    fs[0] = windLoHz * 1.1; this.windLowR.setTargetFrom(fs, 0, false);

    const windHiHz = 820 + (speed * 22 < 1700 ? speed * 22 : 1700) * (1 - cockpit * (this.openTop ? 0.12 : 0.45));
    fs[0] = windHiHz; fs[1] = 0.85; this.windHighL.setTargetFrom(fs, 0, false);
    fs[0] = windHiHz * 1.12; this.windHighR.setTargetFrom(fs, 0, false);

    s[C_SQUEAL_DRIFT] = s[C_SQUEAL_DRIFT]! + (nBufA[0]! - s[C_SQUEAL_DRIFT]!) * 0.012;
    s[C_SQUEAL_WOB] = s[C_SQUEAL_WOB]! + (nBufB[0]! - s[C_SQUEAL_WOB]!) * 0.08;
    const dr = s[C_SQUEAL_DRIFT]! * 1.6;
    const sqWander = 1 + (dr < -0.1 ? -0.1 : dr > 0.1 ? 0.1 : dr);
    const p1Raw = (790 + slip * 190 - wet * 160 + s[C_SQUEAL_WOB]! * 75) * sqWander;
    const p2Raw = (1380 + slip * 260 - wet * 240 + s[C_SQUEAL_WOB]! * 120) * (2 - sqWander);
    const sqP1 = p1Raw < 450 ? 450 : p1Raw > 1400 ? 1400 : p1Raw;
    const sqP2 = p2Raw < 850 ? 850 : p2Raw > 2400 ? 2400 : p2Raw;
    s[C_SQ_P1] = sqP1; s[C_SQ_P2] = sqP2;
    fs[0] = sqP1; fs[1] = 5.2; this.squealBp1.setTargetFrom(fs, 0, false);
    fs[0] = sqP2; fs[1] = 6.2; this.squealBp2.setTargetFrom(fs, 0, false);

    // Optional sample loops & puddle splash trigger (pass params via Float64Array to avoid boxing)
    const wheelPan = wheelView * wheelSide * 0.62;
    if (this.hasSquealSample) {
      const spN = speed / 7 > 1 ? 1 : speed / 7;
      const rt = 0.86 + slip * 0.24 + s[C_SQUEAL_DRIFT]! * 0.35;
      fs[0] = Math.pow(slip, 1.35) * spN * (1 - wet * 0.65) * 0.22;
      fs[1] = rt < 0.7 ? 0.7 : rt > 1.35 ? 1.35 : rt;
      fs[2] = wheelPan;
      this.squealHandle = this.updateLoopVoice(this.squealHandle, 'tyre_squeal');
    }
    if (this.hasWindSample) {
      const pace = speed / 65 > 1.3 ? 1.3 : speed / 65;
      const rt = 0.75 + speed * 0.01;
      fs[0] = pace * pace * (1 - cockpit * (this.openTop ? 0.18 : 0.62)) * 0.14;
      fs[1] = rt < 0.7 ? 0.7 : rt > 1.5 ? 1.5 : rt;
      fs[2] = 0;
      this.windHandle = this.updateLoopVoice(this.windHandle, 'wind_ext');
    }
    if (this.hasGravelSample) {
      const spN = speed / 16 > 1 ? 1 : speed / 16;
      const rt = 0.75 + speed * 0.015;
      fs[0] = offroad * spN * 0.22;
      fs[1] = rt > 1.5 ? 1.5 : rt;
      fs[2] = wheelPan;
      this.gravelHandle = this.updateLoopVoice(this.gravelHandle, 'gravel_loop');
    }
    if (this.hasDryRollSample) {
      const spN = speed / 28 > 1 ? 1 : speed / 28;
      const rt = 0.65 + speed * 0.016;
      fs[0] = spN * (1 - offroad * 0.7) * (1 - wet * 0.5) * 0.14;
      fs[1] = rt > 1.6 ? 1.6 : rt;
      fs[2] = wheelPan;
      this.dryRollHandle = this.updateLoopVoice(this.dryRollHandle, 'tyre_roll_dry');
    }
    if (this.hasWetRollSample) {
      const spN = speed / 25 > 1 ? 1 : speed / 25;
      const rt = 0.7 + speed * 0.015;
      fs[0] = spN * wet * 0.18;
      fs[1] = rt > 1.5 ? 1.5 : rt;
      fs[2] = wheelPan;
      this.wetRollHandle = this.updateLoopVoice(this.wetRollHandle, 'tyre_roll_wet');
    }

    if (wet > 0.35 && speed > 10 && tgtTunnel < 0.5) {
      s[C_PUDDLE_TMR] = s[C_PUDDLE_TMR]! - blockSec * (0.4 + speed * 0.025);
      if (s[C_PUDDLE_TMR]! <= 0) {
        s[C_PUDDLE_TMR] = 1.8 + ((nBufA[1]! + 1) * 0.5) * 2.8;
        const pe = 0.38 + wet * 0.52;
        s[C_PUDDLE_ENV] = pe < 0.28 ? 0.28 : pe > 0.9 ? 0.9 : pe;
        s[C_PUDDLE_ATK] = 0;
        if (this.hasPuddleSample && this.samples) {
          const spN = speed / 28 > 1 ? 1 : speed / 28;
          const pg = 0.12 * wet * spN;
          this.playOptsOneShot.bus = 'chassis';
          this.playOptsOneShot.gain = pg < 0.04 ? 0.04 : pg > 0.18 ? 0.18 : pg;
          this.playOptsOneShot.rate = 0.88 + ((nBufB[1]! + 1) * 0.5) * 0.28;
          this.playOptsOneShot.pan = nBufA[2]! * 0.55;
          this.samples.play('puddle_splash', this.playOptsOneShot as PlaySampleOptions);
        }
      }
    }
  }

  private renderTyreGroup(buses: BusBuffers, count: number): void {
    const s = this.st, invSr = this.invSr;
    const speed = s[C_SPEED]!, slip = s[C_SLIP]!, offroad = s[C_OFFROAD]!, wet = s[C_WET]!, brake = s[C_BRAKE]!;
    const cockpit = s[C_COCKPIT]!, hood = s[C_HOOD]!, bumper = s[C_BUMPER]!, wheelView = s[C_WHEEL]!, wheelSide = s[C_WHEELSIDE]!;
    const nBufA = this.noiseBufA, nBufB = this.noiseBufB;
    const tyreL = this.tyreLBuf, tyreR = this.tyreRBuf;
    const t1 = this.tmp1, t2 = this.tmp2, t3 = this.tmp3, t4 = this.tmp4, aux = this.auxMono;
    tyreL.fill(0, 0, count); tyreR.fill(0, 0, count);

    const tyreViewGain = 1 + bumper * 0.35 + wheelView * 0.45 - cockpit * 0.12;
    const sprayViewGain = 1 + hood * 0.3 + bumper * 0.25 + wheelView * 0.35;

    const sp30 = speed / 30 > 1 ? 1 : speed / 30;
    const asphaltBase = sp30 * (1 - offroad * 0.62) * tyreViewGain;
    if (asphaltBase > 1e-4) {
      this.roadSubL.processBlockTo(this.brownBufL, t1, count);
      this.roadSubR.processBlockTo(this.brownBufR, t2, count);
      this.cavityL.processBlockTo(nBufA, t3, count);
      this.cavityR.processBlockTo(nBufB, t4, count);
      for (let i = 0; i < count; i++) {
        tyreL[i] = (t1[i]! * 0.24 + t3[i]! * 0.05) * asphaltBase;
        tyreR[i] = (t2[i]! * 0.24 + t4[i]! * 0.05) * asphaltBase;
      }
      const gScale = asphaltBase * 0.018 * (1 - wet * 0.35);
      this.grainL.processBlockTo(this.grainInL, t1, count);
      this.grainR.processBlockTo(this.grainInR, t2, count);
      for (let i = 0; i < count; i++) {
        tyreL[i] = tyreL[i]! + t1[i]! * gScale;
        tyreR[i] = tyreR[i]! + t2[i]! * gScale;
      }
    }

    const sp12 = speed / 12 > 1 ? 1 : speed / 12;
    const sp35 = speed / 35 > 1 ? 1 : speed / 35;
    const wetGain = wet * sp12 * (0.45 + 0.55 * sp35) * sprayViewGain;
    if (wetGain > 1e-4) {
      this.wetSprayL.processBlockTo(nBufA, t1, count);
      this.wetSprayR.processBlockTo(nBufB, t2, count);
      this.wetFizzL.processBlockTo(nBufB, t3, count);
      this.wetFizzR.processBlockTo(nBufA, t4, count);
      const sScale = wetGain * 0.025, fScale = wetGain * 0.012;
      for (let i = 0; i < count; i++) {
        tyreL[i] = tyreL[i]! + t1[i]! * sScale + t3[i]! * fScale;
        tyreR[i] = tyreR[i]! + t2[i]! * sScale + t4[i]! * fScale;
      }
    }

    let puddleEnv = s[C_PUDDLE_ENV]!, puddleAtk = s[C_PUDDLE_ATK]!;
    if (puddleEnv > 1e-4) {
      const pDecay = this.puddleDecay, pAtkStep = this.puddleAtkStep;
      for (let i = 0; i < count; i++) aux[i] = nBufA[i]! * 0.7 + nBufB[i]! * 0.3;
      this.puddleBp.processBlock(aux, count);
      const pScale = 0.045 * (this.hasPuddleSample ? 0.35 : 1);
      for (let i = 0; i < count; i++) {
        puddleAtk = puddleAtk + pAtkStep < 1 ? puddleAtk + pAtkStep : 1;
        const v = aux[i]! * puddleEnv * puddleAtk * pScale;
        tyreL[i] = tyreL[i]! + v * 1.08; tyreR[i] = tyreR[i]! + v * 0.92;
        puddleEnv *= pDecay;
      }
      s[C_PUDDLE_ENV] = puddleEnv > -1e-20 && puddleEnv < 1e-20 ? 0 : puddleEnv;
      s[C_PUDDLE_ATK] = puddleAtk;
    }

    const mv = speed / 6 > 1 ? 1 : speed / 6;
    const scRaw = (slip - 0.06) / 0.65;
    const scrubGain = (scRaw < 0 ? 0 : scRaw > 1 ? 1 : scRaw) * mv * tyreViewGain * 0.14;
    const sqRaw = (slip - 0.14) / 0.86;
    const sqGain = Math.pow(sqRaw < 0 ? 0 : sqRaw > 1 ? 1 : sqRaw, 1.3) * mv * (1 - wet * 0.68) * tyreViewGain * (this.hasSquealSample ? 0.45 : 1);
    if (scrubGain > 1e-4 || sqGain > 1e-4) {
      this.scrubBp.processBlockTo(nBufA, t1, count);
      if (sqGain > 1e-4) {
        this.squealBp1.processBlockTo(nBufA, t2, count);
        this.squealBp2.processBlockTo(nBufB, t3, count);
        let sqPh1 = s[C_SQUEAL_PH1]!, sqPh2 = s[C_SQUEAL_PH2]!;
        const sqP1 = s[C_SQ_P1]!, sqP2 = s[C_SQ_P2]!;
        for (let i = 0; i < count; i++) {
          sqPh1 += sqP1 * (1 + nBufB[i]! * 0.11) * invSr; if (sqPh1 >= 1) sqPh1 -= 1;
          sqPh2 += sqP2 * (1 + nBufA[i]! * 0.09) * invSr; if (sqPh2 >= 1) sqPh2 -= 1;
          const o1 = Math.tanh(Math.sin(sqPh1 * TWO_PI) * 1.45 + 0.2 * Math.sin(sqPh1 * TWO_PI * 2));
          const o2 = Math.tanh(Math.sin(sqPh2 * TWO_PI) * 1.2);
          const v = t1[i]! * scrubGain + (o1 * 0.03 + o2 * 0.018 + (t2[i]! * 1.25 + t3[i]! * 0.85) * 0.09) * sqGain;
          tyreL[i] = tyreL[i]! + v; tyreR[i] = tyreR[i]! + v;
        }
        s[C_SQUEAL_PH1] = sqPh1; s[C_SQUEAL_PH2] = sqPh2;
      } else {
        for (let i = 0; i < count; i++) {
          const v = t1[i]! * scrubGain;
          tyreL[i] = tyreL[i]! + v; tyreR[i] = tyreR[i]! + v;
        }
      }
    }

    const gravGain = offroad * sp12 * tyreViewGain;
    if (gravGain > 1e-4) {
      this.gravelBedL.processBlockTo(nBufA, t1, count); this.gravelBedR.processBlockTo(nBufB, t2, count);
      this.gravelPingL.processBlockTo(nBufA, t3, count); this.gravelPingR.processBlockTo(nBufB, t4, count);
      let gHitL = s[C_GRAV_HIT_L]!, gHitR = s[C_GRAV_HIT_R]!;
      const gDecay = this.gravDecay, hitProb = (22 + speed * 14) * invSr;
      for (let i = 0; i < count; i++) {
        if ((nBufA[i]! + 1) * 0.5 < hitProb) gHitL = 0.5 + ((nBufB[i]! + 1) * 0.5) * 0.8;
        if ((nBufB[i]! + 1) * 0.5 < hitProb) gHitR = 0.5 + ((nBufA[i]! + 1) * 0.5) * 0.8;
        gHitL *= gDecay; gHitR *= gDecay;
        tyreL[i] = tyreL[i]! + (t1[i]! * 0.075 + t3[i]! * (0.04 + gHitL * 0.48)) * gravGain;
        tyreR[i] = tyreR[i]! + (t2[i]! * 0.075 + t4[i]! * (0.04 + gHitR * 0.48)) * gravGain;
      }
      s[C_GRAV_HIT_L] = gHitL > -1e-20 && gHitL < 1e-20 ? 0 : gHitL;
      s[C_GRAV_HIT_R] = gHitR > -1e-20 && gHitR < 1e-20 ? 0 : gHitR;
    }

    if (brake > 0.15 && speed > 1.2) {
      this.brakeBp.processBlockTo(nBufA, t1, count);
      const sp20 = speed / 20 > 1 ? 1 : speed / 20;
      const padScale = brake * sp20 * 0.05 * tyreViewGain;
      const sqActive = speed < 15 && brake < 0.65;
      const uSp = (speed - 1.2) / 13.8;
      const sqEnv = sqActive ? Math.sin((uSp < 0 ? 0 : uSp > 1 ? 1 : uSp) * Math.PI) * brake * 0.011 : 0;
      let brPh = s[C_BRAKE_PH]!;
      const brStep = (3080 + speed * 14) * invSr;
      for (let i = 0; i < count; i++) {
        let v = t1[i]! * padScale;
        if (sqActive) { brPh += brStep; if (brPh >= 1) brPh -= 1; v += Math.sin(brPh * TWO_PI) * sqEnv; }
        tyreL[i] = tyreL[i]! + v; tyreR[i] = tyreR[i]! + v;
      }
      s[C_BRAKE_PH] = brPh;
    }

    const outL = buses.chassis.left, outR = buses.chassis.right;
    const wp = wheelView * wheelSide * 0.62;
    const wPanAng = ((wp < -0.75 ? -0.75 : wp > 0.75 ? 0.75 : wp) + 1) * (Math.PI * 0.25);
    const wGainL = Math.cos(wPanAng) * Math.SQRT2, wGainR = Math.sin(wPanAng) * Math.SQRT2;
    for (let i = 0; i < count; i++) {
      outL[i] = outL[i]! + tyreL[i]! * wGainL;
      outR[i] = outR[i]! + tyreR[i]! * wGainR;
    }
  }

  private renderChassisExtras(buses: BusBuffers, frame: AudioFrame, count: number): void {
    const s = this.st, invSr = this.invSr, blockSec = count * invSr;
    const speed = s[C_SPEED]!, scrape = s[C_SCRAPE]!, rad = s[C_RAD]!;
    const cockpit = s[C_COCKPIT]!, hood = s[C_HOOD]!, bumper = s[C_BUMPER]!;
    const rumbleLvl = s[C_RUMBLE_LVL]!, prevRumLvl = s[C_PREV_RUM]!, rumbleSide = s[C_RUMBLE_SIDE]!;
    const wiperOn = s[C_WIPER_ON]!;
    const nBufA = this.noiseBufA, nBufB = this.noiseBufB;
    const t1 = this.tmp1, t2 = this.tmp2, t3 = this.tmp3, t4 = this.tmp4, aux = this.auxMono;
    const outL = buses.chassis.left, outR = buses.chassis.right;

    // Rumble strip (exact speed / 0.32 Hz groove rate, >= 4 dB active side ILD)
    if ((rumbleLvl > 1e-4 || prevRumLvl > 1e-4) && speed > 0.5) {
      let gPh = s[C_GROOVE_PH]!, lvl = prevRumLvl;
      const gStep = (speed / RUMBLE_GROOVE_M) * invSr, lvlStep = (rumbleLvl - prevRumLvl) / count;
      for (let i = 0; i < count; i++) {
        lvl += lvlStep; gPh += gStep; if (gPh >= 1) gPh -= 1;
        const strike = gPh < 0.36 ? 1 - gPh / 0.36 : 0;
        aux[i] = (Math.sin(gPh * TWO_PI) * 0.52 + Math.sin(gPh * TWO_PI * 2) * 0.24 +
          Math.sin(gPh * TWO_PI * 3) * 0.1 + (strike - 0.18) * 0.35 + nBufA[i]! * strike * 0.28) * lvl * 0.3;
      }
      s[C_GROOVE_PH] = gPh;
      this.rumbleLp.processBlock(aux, count);
      const rs = rumbleSide * 0.82;
      const panAng = ((rs < -0.82 ? -0.82 : rs > 0.82 ? 0.82 : rs) + 1) * (Math.PI * 0.25);
      const rGL = Math.cos(panAng) * 1.25, rGR = Math.sin(panAng) * 1.25;
      for (let i = 0; i < count; i++) { outL[i] = outL[i]! + aux[i]! * rGL; outR[i] = outR[i]! + aux[i]! * rGR; }
    }

    // Bridge expansion joints (front + rear axle double-thump)
    let rearDelay = s[C_REAR_DELAY]!, jointEnv = s[C_JOINT_ENV]!;
    if (rearDelay > 0 || jointEnv > 1e-4) {
      let jPh1 = s[C_JOINT_PH1]!, jPh2 = s[C_JOINT_PH2]!, jNoise = s[C_JOINT_NOISE]!;
      const jDecay = this.jointDecay, jNDecay = this.jointNoiseDecay, jScale = 0.3 * (1 + bumper * 0.3);
      for (let i = 0; i < count; i++) {
        if (rearDelay > 0) {
          rearDelay -= invSr;
          if (rearDelay <= 0) {
            rearDelay = 0;
            const re = (0.38 + speed * 0.012) * 0.65;
            const cRe = re < 0.2 ? 0.2 : re > 0.58 ? 0.58 : re;
            if (cRe > jointEnv) jointEnv = cRe;
            if (0.55 > jNoise) jNoise = 0.55;
          }
        }
        if (jointEnv > 1e-4) {
          jPh1 += 96 * invSr; if (jPh1 >= 1) jPh1 -= 1;
          jPh2 += 172 * invSr; if (jPh2 >= 1) jPh2 -= 1;
          const th = (Math.sin(jPh1 * TWO_PI) * 0.58 + Math.sin(jPh2 * TWO_PI) * 0.34 + nBufA[i]! * jNoise * 0.5) * jointEnv * jScale;
          outL[i] = outL[i]! + th; outR[i] = outR[i]! + th;
          jointEnv *= jDecay; jNoise *= jNDecay;
        }
      }
      s[C_REAR_DELAY] = rearDelay; s[C_JOINT_PH1] = jPh1; s[C_JOINT_PH2] = jPh2;
      s[C_JOINT_ENV] = jointEnv > -1e-20 && jointEnv < 1e-20 ? 0 : jointEnv;
      s[C_JOINT_NOISE] = jNoise > -1e-20 && jNoise < 1e-20 ? 0 : jNoise;
    }

    // Aerodynamic wind
    const pace = speed / 62 > 1.45 ? 1.45 : speed / 62;
    const windGain = pace * pace * (1 - cockpit * (this.openTop ? 0.15 : 0.52)) * (1 + hood * 0.2) * (this.hasWindSample ? 0.55 : 1);
    if (windGain > 1e-4) {
      this.windLowL.processBlockTo(nBufA, t1, count); this.windLowR.processBlockTo(nBufB, t2, count);
      this.windHighL.processBlockTo(nBufA, t3, count); this.windHighR.processBlockTo(nBufB, t4, count);
      let wg = s[C_WIND_GUST]!;
      const wgStep = (0.45 + speed * 0.015) * invSr;
      for (let i = 0; i < count; i++) {
        wg += wgStep; if (wg >= 1) wg -= 1;
        const gMod = (0.86 + 0.14 * Math.sin(wg * TWO_PI)) * windGain;
        outL[i] = outL[i]! + (t1[i]! * 0.1 + t3[i]! * 0.025) * gMod;
        outR[i] = outR[i]! + (t2[i]! * 0.1 + t4[i]! * 0.025) * gMod;
      }
      s[C_WIND_GUST] = wg;
    }

    // Windscreen wipers in cockpit rain
    if (wiperOn > 1e-3) {
      this.wiperBp.processBlockTo(nBufA, t1, count);
      let wPh = s[C_WIPER_PH]!;
      const sp50 = speed / 50 > 1 ? 1 : speed / 50;
      const wStep = (0.82 + sp50 * 0.35) * invSr, wScale = wiperOn * 0.135 * (this.hasWiperSample ? 0.35 : 1);
      for (let i = 0; i < count; i++) {
        const prevW = wPh; wPh += wStep; if (wPh >= 1) wPh -= 1;
        if (this.hasWiperSample && this.samples && ((prevW <= 0.05 && wPh > 0.05) || (prevW <= 0.48 && wPh > 0.48))) {
          this.playOptsOneShot.bus = 'chassis'; this.playOptsOneShot.gain = 0.13 * wiperOn;
          this.playOptsOneShot.rate = prevW <= 0.05 ? 1.0 : 0.94; this.playOptsOneShot.pan = 0;
          this.samples.play('wiper_swish', this.playOptsOneShot as PlaySampleOptions);
        }
        let swEnv = 0, swPan = 0;
        if (wPh > 0.05 && wPh < 0.38) { const u = (wPh - 0.05) / 0.33; swEnv = Math.sin(u * Math.PI); swPan = -0.35 + u * 0.7; }
        else if (wPh > 0.48 && wPh < 0.81) { const u = (wPh - 0.48) / 0.33; swEnv = Math.sin(u * Math.PI); swPan = 0.35 - u * 0.7; }
        if (swEnv > 1e-3) {
          const sw = t1[i]! * swEnv * wScale;
          outL[i] = outL[i]! + sw * (0.75 - swPan * 0.35); outR[i] = outR[i]! + sw * (0.75 + swPan * 0.35);
        }
      }
      s[C_WIPER_PH] = wPh;
    }

    // Metal barrier scrape
    if (scrape > 0.05) {
      this.scrapeBp1.processBlockTo(nBufA, t1, count); this.scrapeBp2.processBlockTo(nBufB, t2, count);
      const scNorm = scrape / 35 > 1 ? 1 : scrape / 35, scBase = 0.28 + 0.72 * scNorm;
      let scCh = s[C_SCRAPE_CHAT]!; const scStep = (28 + scNorm * 45) * invSr;
      for (let i = 0; i < count; i++) {
        scCh += scStep; if (scCh >= 1) scCh -= 1;
        const v = (t1[i]! * 0.14 + t2[i]! * 0.095) * (0.65 + 0.35 * Math.abs(Math.sin(scCh * TWO_PI))) * scBase;
        outL[i] = outL[i]! + v; outR[i] = outR[i]! + v;
      }
      s[C_SCRAPE_CHAT] = scCh;
    }

    // Spike puncture hiss + blown tyre flap at wheel rotation rate speed/(2*pi*r)
    let spikeTimer = s[C_SPIKE_TIMER]!, spikePop = s[C_SPIKE_POP]!, spikeHiss = s[C_SPIKE_HISS]!;
    if (spikeTimer > 0) { spikeTimer = spikeTimer - blockSec > 0 ? spikeTimer - blockSec : 0; s[C_SPIKE_TIMER] = spikeTimer; }
    if (spikePop > 1e-4 || spikeHiss > 1e-4) {
      this.hissHp.processBlockTo(nBufA, t1, count);
      const popDecay = this.popDecay, hissDecay = this.hissDecay;
      const impL = buses.impact.left, impR = buses.impact.right;
      for (let i = 0; i < count; i++) {
        const v = Math.sin(spikePop * 34) * spikePop * 0.36 + t1[i]! * spikeHiss * 0.24;
        impL[i] = impL[i]! + v; impR[i] = impR[i]! + v;
        spikePop *= popDecay; spikeHiss *= hissDecay;
      }
      s[C_SPIKE_POP] = spikePop > -1e-20 && spikePop < 1e-20 ? 0 : spikePop;
      s[C_SPIKE_HISS] = spikeHiss > -1e-20 && spikeHiss < 1e-20 ? 0 : spikeHiss;
    }
    if ((frame.chassis.tyreDamaged || spikeTimer > 0) && speed > 1.0) {
      let fPh = s[C_FLAP_PH]!, fEnv = s[C_FLAP_ENV]!, fTone = s[C_FLAP_TONE]!;
      const fStep = (speed / (TWO_PI * s[C_WHEEL_R]!)) * invSr, fDecay = this.flapDecay;
      for (let i = 0; i < count; i++) {
        fPh += fStep;
        if (fPh >= 1) {
          fPh -= 1;
          const fe = 0.45 + speed * 0.015;
          fEnv = fe < 0.4 ? 0.4 : fe > 1 ? 1 : fe;
          fTone = 0;
        }
        if (fEnv > 1e-4) {
          fTone += 148 * invSr; if (fTone >= 1) fTone -= 1;
          aux[i] = (Math.sin(fTone * TWO_PI) * 0.55 + nBufA[i]! * 0.65) * fEnv * 0.32;
          fEnv *= fDecay;
        } else aux[i] = 0;
      }
      this.flapLp.processBlock(aux, count);
      for (let i = 0; i < count; i++) { outL[i] = outL[i]! + aux[i]!; outR[i] = outR[i]! + aux[i]!; }
      s[C_FLAP_PH] = fPh; s[C_FLAP_TONE] = fTone;
      s[C_FLAP_ENV] = fEnv > -1e-20 && fEnv < 1e-20 ? 0 : fEnv;
    }

    // Radiator steam hiss
    if (rad > 0.05) {
      this.steamBp.processBlockTo(nBufB, t1, count);
      let sm = s[C_STEAM_MOD]!; const smStep = (9.5 + rad * 4) * invSr, rScale = rad * 0.1;
      for (let i = 0; i < count; i++) {
        sm += smStep; if (sm >= 1) sm -= 1;
        const v = t1[i]! * rScale * (0.78 + 0.22 * Math.sin(sm * TWO_PI));
        outL[i] = outL[i]! + v; outR[i] = outR[i]! + v;
      }
      s[C_STEAM_MOD] = sm;
    }
  }

  render(buses: BusBuffers, frame: AudioFrame, count: number): void {
    this.ensureCapacity(count);
    this.syncSamples();
    this.updateControlsAndNoise(frame, count);
    this.renderTyreGroup(buses, count);
    this.renderChassisExtras(buses, frame, count);
  }
}
