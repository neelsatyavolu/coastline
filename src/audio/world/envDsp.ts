/**
 * Coastal weather, surf, gulls, rain (exterior vs. cockpit), thunder, foghorn,
 * night crickets, coast town ambience, and tunnel air bed.
 * Block-processed with pre-allocated Float32Arrays for zero steady-state allocations.
 */

import { isSubnormalNumber, SmoothedBiquad } from '../dsp/primitives';
import type { PlaySampleOptions, SamplePlayer } from '../samples/player';
import type { AudioEvent, AudioFrame, BusBuffers, CarId, SoundModule } from '../types';
import { EventsDsp } from './eventsDsp';

const TWO_PI = Math.PI * 2;

// Float64Array state indices (zero boxing)
const E_SEAPAN = 0, E_TUNNEL = 1, E_TOWN = 2, E_COCKPIT = 3, E_SPEED = 4;
const E_RAIN = 5, E_FOG = 6, E_NIGHT = 7, E_DUSK = 8, E_GOLD = 9, E_TIME = 10;
const E_SURF_BR_L = 11, E_SURF_BR_R = 12, E_WAVE_TMR = 13, E_WAVE_ENV = 14;
const E_GULL_TMR = 15, E_GULL_T = 16, E_GULL_DUR = 17, E_GULL_PH = 18;
const E_GULL_PAN = 19, E_GULL_PITCH = 20, E_FOG_TMR = 21, E_FOG_T = 22, E_FOG_PH = 23;
const E_THUN_TMR = 24, E_THUN_T = 25, E_THUN_DUR = 26, E_THUN_PAN = 27;
const E_CRK_PH1 = 28, E_CRK_PH2 = 29, E_CRK_PH3 = 30, E_DROP_L = 31, E_DROP_R = 32;
const E_ROOF_L = 33, E_ROOF_R = 34, E_TOWN_HUM = 35, E_TOWN_BELL_TMR = 36;
const E_TOWN_BELL_ENV = 37, E_TOWN_BELL_PH = 38, E_TUN_HUM_PH = 39;
const E_WAVE_FLIP = 40, E_GULL_FLIP = 41, E_THUN_FLIP = 42, E_PREV_TUN = 43, E_STATE_LEN = 44;

interface MutablePlayOpts {
  bus: 'ambience'; gain: number; rate: number; pan: number; loop: boolean; priority: number;
}

export class EnvDsp implements SoundModule {
  private readonly samples?: SamplePlayer;
  private readonly events: EventsDsp;
  private rngA = 0x517cc1b7 | 1;
  private rngB = 0x9e3779b9 | 1;
  private rngC = 0x27d4eb2d | 1;
  private readonly st = new Float64Array(E_STATE_LEN);
  private readonly vScratch = new Float64Array(3);

  private readonly surfLowL: SmoothedBiquad; private readonly surfLowR: SmoothedBiquad;
  private readonly surfFoamL: SmoothedBiquad; private readonly surfFoamR: SmoothedBiquad;
  private readonly waveCrashBp: SmoothedBiquad; private readonly gullFormant: SmoothedBiquad;
  private readonly rainExtL: SmoothedBiquad; private readonly rainExtR: SmoothedBiquad;
  private readonly rainDropL: SmoothedBiquad; private readonly rainDropR: SmoothedBiquad;
  private readonly rainCabL: SmoothedBiquad; private readonly rainCabR: SmoothedBiquad;
  private readonly rainRoofL: SmoothedBiquad; private readonly rainRoofR: SmoothedBiquad;
  private readonly thunSub: SmoothedBiquad; private readonly thunCrack: SmoothedBiquad;
  private readonly fogHornBp: SmoothedBiquad; private readonly townBedL: SmoothedBiquad;
  private readonly townBedR: SmoothedBiquad; private readonly crkBandL: SmoothedBiquad;
  private readonly crkBandR: SmoothedBiquad; private readonly tunnelAirLp: SmoothedBiquad;
  private readonly allFilters: readonly SmoothedBiquad[];

  private bufSize = 0;
  private nA!: Float32Array; private nB!: Float32Array; private nC!: Float32Array;
  private brL!: Float32Array; private brR!: Float32Array;
  private t1!: Float32Array; private t2!: Float32Array;
  private t3!: Float32Array; private t4!: Float32Array;
  private aux!: Float32Array;

  private surfHandle = -1; private rainExtHandle = -1; private rainIntHandle = -1;
  private cricketsHandle = -1; private townHandle = -1; private lastDecodedBytes = -1;
  private hasSurfSample = false; private hasWave1 = false; private hasWave2 = false;
  private hasGull1 = false; private hasGull2 = false; private hasRainExt = false;
  private hasRainInt = false; private hasThun1 = false; private hasThun2 = false;
  private hasFoghorn = false; private hasCrickets = false; private hasTownSample = false;

  private readonly playOptsLoop: MutablePlayOpts;
  private readonly playOptsOneShot: MutablePlayOpts;

  private openTop = false;
  private readonly invSr: number;
  private readonly waveDecay: number;
  private readonly dropDecay: number;
  private readonly roofDecay: number;
  private readonly bellDecay: number;

  constructor(sampleRate: number, samples?: SamplePlayer, initialBlockSize = 128) {
    this.samples = samples;
    this.events = new EventsDsp(sampleRate, samples, initialBlockSize);
    this.invSr = 1 / sampleRate;
    this.waveDecay = Math.exp(-1 / (1.35 * sampleRate));
    this.dropDecay = Math.exp(-1 / (0.004 * sampleRate));
    this.roofDecay = Math.exp(-1 / (0.011 * sampleRate));
    this.bellDecay = Math.exp(-1 / (0.55 * sampleRate));
    this.initTimers();

    const mk = (k: 'lowpass' | 'highpass' | 'bandpass', f: number, q: number): SmoothedBiquad =>
      new SmoothedBiquad(k, sampleRate, f, q, 0, 0.025);

    this.surfLowL = mk('lowpass', 360, 0.65); this.surfLowR = mk('lowpass', 410, 0.65);
    this.surfFoamL = mk('bandpass', 2400, 0.85); this.surfFoamR = mk('bandpass', 2800, 0.85);
    this.waveCrashBp = mk('bandpass', 720, 0.7); this.gullFormant = mk('bandpass', 1850, 3.6);
    this.rainExtL = mk('bandpass', 2550, 1.0); this.rainExtR = mk('bandpass', 3000, 1.0);
    this.rainDropL = mk('bandpass', 4050, 1.55); this.rainDropR = mk('bandpass', 4550, 1.55);
    this.rainCabL = mk('lowpass', 820, 0.75); this.rainCabR = mk('lowpass', 880, 0.75);
    this.rainRoofL = mk('bandpass', 460, 1.8); this.rainRoofR = mk('bandpass', 540, 1.8);
    this.thunSub = mk('lowpass', 115, 0.8); this.thunCrack = mk('bandpass', 380, 0.9);
    this.fogHornBp = mk('lowpass', 370, 0.9); this.townBedL = mk('bandpass', 460, 0.72);
    this.townBedR = mk('bandpass', 820, 0.72); this.crkBandL = mk('bandpass', 4650, 2.4);
    this.crkBandR = mk('bandpass', 5250, 2.4); this.tunnelAirLp = mk('lowpass', 210, 0.7);
    this.allFilters = [
      this.surfLowL, this.surfLowR, this.surfFoamL, this.surfFoamR, this.waveCrashBp,
      this.gullFormant, this.rainExtL, this.rainExtR, this.rainDropL, this.rainDropR,
      this.rainCabL, this.rainCabR, this.rainRoofL, this.rainRoofR, this.thunSub,
      this.thunCrack, this.fogHornBp, this.townBedL, this.townBedR, this.crkBandL,
      this.crkBandR, this.tunnelAirLp,
    ];

    this.playOptsLoop = { bus: 'ambience', gain: 0, rate: 1, pan: 0, loop: true, priority: 40 };
    this.playOptsOneShot = { bus: 'ambience', gain: 0.25, rate: 1, pan: 0, loop: false, priority: 50 };
    this.ensureCapacity(initialBlockSize);
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufSize) return;
    this.bufSize = n;
    this.nA = new Float32Array(n); this.nB = new Float32Array(n); this.nC = new Float32Array(n);
    this.brL = new Float32Array(n); this.brR = new Float32Array(n);
    this.t1 = new Float32Array(n); this.t2 = new Float32Array(n);
    this.t3 = new Float32Array(n); this.t4 = new Float32Array(n);
    this.aux = new Float32Array(n);
  }

  private initTimers(): void {
    const s = this.st;
    s[E_SEAPAN] = 1; s[E_GOLD] = 1; s[E_WAVE_TMR] = 1.8; s[E_GULL_TMR] = 2.4;
    s[E_FOG_TMR] = 0.55; s[E_THUN_TMR] = 2.2; s[E_TOWN_BELL_TMR] = 3.2;
    s[E_GULL_DUR] = 0.7; s[E_THUN_DUR] = 2.8;
  }

  setCar(id: CarId): void { this.openTop = id === 'vanquish' || id === '720s'; }
  setFrame(_frame: AudioFrame): void {}
  handleEvent(event: AudioEvent): void { this.events.handleEvent(event); }

  reset(): void {
    this.st.fill(0);
    this.initTimers();
    this.stopLoops();
    this.events.reset();
    for (let i = 0; i < this.allFilters.length; i++) this.allFilters[i]!.reset();
  }

  private stopLoops(): void {
    if (!this.samples) return;
    if (this.surfHandle >= 64) this.samples.stopVoice(this.surfHandle, false);
    if (this.rainExtHandle >= 64) this.samples.stopVoice(this.rainExtHandle, false);
    if (this.rainIntHandle >= 64) this.samples.stopVoice(this.rainIntHandle, false);
    if (this.cricketsHandle >= 64) this.samples.stopVoice(this.cricketsHandle, false);
    if (this.townHandle >= 64) this.samples.stopVoice(this.townHandle, false);
    this.surfHandle = -1; this.rainExtHandle = -1; this.rainIntHandle = -1;
    this.cricketsHandle = -1; this.townHandle = -1;
  }

  private syncSamples(): void {
    if (!this.samples) return;
    const bytes = this.samples.getDecodedBytes();
    if (bytes === this.lastDecodedBytes) return;
    this.lastDecodedBytes = bytes;
    this.hasSurfSample = this.samples.hasSample('surf_bed');
    this.hasWave1 = this.samples.hasSample('wave_break_1');
    this.hasWave2 = this.samples.hasSample('wave_break_2');
    this.hasGull1 = this.samples.hasSample('gulls_1');
    this.hasGull2 = this.samples.hasSample('gulls_2');
    this.hasRainExt = this.samples.hasSample('rain_ext');
    this.hasRainInt = this.samples.hasSample('rain_int');
    this.hasThun1 = this.samples.hasSample('thunder_1');
    this.hasThun2 = this.samples.hasSample('thunder_2');
    this.hasFoghorn = this.samples.hasSample('foghorn');
    this.hasCrickets = this.samples.hasSample('night_crickets');
    this.hasTownSample = this.samples.hasSample('town_bed');
  }

  private updateLoopVoice(handle: number, id: string): number {
    if (!this.samples) return -1;
    const gain = this.vScratch[0]!;
    if (gain < 0.002) {
      if (handle >= 64) this.samples.stopVoice(handle, false);
      return -1;
    }
    if (handle >= 64 && this.samples.isPlaying(handle)) {
      this.samples.setVoiceParamsPanFrom(handle, this.vScratch, 0);
      return handle;
    }
    this.playOptsLoop.bus = 'ambience';
    this.playOptsLoop.gain = gain;
    this.playOptsLoop.rate = this.vScratch[1]!;
    this.playOptsLoop.pan = this.vScratch[2]!;
    return this.samples.play(id, this.playOptsLoop as PlaySampleOptions);
  }

  hasSubnormalState(): boolean {
    const s = this.st;
    for (let i = 0; i < E_STATE_LEN; i++) if (isSubnormalNumber(s[i]!)) return true;
    for (let i = 0; i < this.allFilters.length; i++) if (this.allFilters[i]!.hasSubnormalState()) return true;
    return this.events.hasSubnormalState();
  }

  private updateEnvControls(frame: AudioFrame, count: number): void {
    const s = this.st, fnv = frame.env, fcam = frame.camera;
    const invSr = this.invSr, blockSec = count * invSr;
    const f = (frame as { _fData?: Float64Array })._fData;

    const rSea = f ? f[16]! : fnv.seaPan;
    const tgtSeaPan = rSea - rSea === 0 ? (rSea < -1 ? -1 : rSea > 1 ? 1 : rSea) : 1;
    const rTun = f ? f[14]! : fnv.tunnel;
    const tgtTunnel = rTun - rTun === 0 ? (rTun < 0 ? 0 : rTun > 1 ? 1 : rTun) : 0;
    const rTwn = f ? f[15]! : fnv.town;
    const tgtTown = rTwn - rTwn === 0 ? (rTwn < 0 ? 0 : rTwn > 1 ? 1 : rTwn) : 0;
    const rSpd = f ? f[7]! : frame.chassis.speed;
    const tgtSpeed = rSpd - rSpd === 0 ? (rSpd < 0 ? 0 : rSpd > 200 ? 200 : rSpd) : 0;
    const tgtCockpit = fcam.view === 'cockpit' ? (this.openTop ? 0.45 : 1.0) : 0;
    const cond = fnv.conditions;
    const tgtRain = cond === 'rain' ? 1 : 0, tgtFog = cond === 'fog' ? 1 : 0;
    const tgtNight = cond === 'night' ? 1 : 0, tgtDusk = cond === 'dusk' ? 1 : 0, tgtGold = cond === 'golden' ? 1 : 0;

    const smAlpha = 1 - Math.exp((-3 * blockSec) / 0.06);
    const tunAlpha = 1 - Math.exp((-3 * blockSec) / 0.05);
    s[E_PREV_TUN] = s[E_TUNNEL]!;
    const seaPan = s[E_SEAPAN]! + (tgtSeaPan - s[E_SEAPAN]!) * smAlpha;
    const tunnel = s[E_TUNNEL]! + (tgtTunnel - s[E_TUNNEL]!) * tunAlpha;
    const town = s[E_TOWN]! + (tgtTown - s[E_TOWN]!) * smAlpha;
    const cockpit = s[E_COCKPIT]! + (tgtCockpit - s[E_COCKPIT]!) * smAlpha;
    const speed = s[E_SPEED]! + (tgtSpeed - s[E_SPEED]!) * smAlpha;
    const rain = s[E_RAIN]! + (tgtRain - s[E_RAIN]!) * smAlpha;
    const fog = s[E_FOG]! + (tgtFog - s[E_FOG]!) * smAlpha;
    const night = s[E_NIGHT]! + (tgtNight - s[E_NIGHT]!) * smAlpha;
    const dusk = s[E_DUSK]! + (tgtDusk - s[E_DUSK]!) * smAlpha;
    const gold = s[E_GOLD]! + (tgtGold - s[E_GOLD]!) * smAlpha;

    s[E_SEAPAN] = seaPan > -1e-20 && seaPan < 1e-20 ? 0 : seaPan;
    s[E_TUNNEL] = tunnel > -1e-20 && tunnel < 1e-20 ? 0 : tunnel;
    s[E_TOWN] = town > -1e-20 && town < 1e-20 ? 0 : town;
    s[E_COCKPIT] = cockpit > -1e-20 && cockpit < 1e-20 ? 0 : cockpit;
    s[E_SPEED] = speed > -1e-20 && speed < 1e-20 ? 0 : speed;
    s[E_RAIN] = rain > -1e-20 && rain < 1e-20 ? 0 : rain;
    s[E_FOG] = fog > -1e-20 && fog < 1e-20 ? 0 : fog;
    s[E_NIGHT] = night > -1e-20 && night < 1e-20 ? 0 : night;
    s[E_DUSK] = dusk > -1e-20 && dusk < 1e-20 ? 0 : dusk;
    s[E_GOLD] = gold > -1e-20 && gold < 1e-20 ? 0 : gold;

    // Fill noise & brownian buffers
    const nA = this.nA, nB = this.nB, nC = this.nC, brL = this.brL, brR = this.brR;
    let rA = this.rngA, rB = this.rngB, rC = this.rngC, sBrL = s[E_SURF_BR_L]!, sBrR = s[E_SURF_BR_R]!;
    for (let i = 0; i < count; i++) {
      rA ^= rA << 13; rA ^= rA >>> 17; rA ^= rA << 5;
      rB ^= rB << 13; rB ^= rB >>> 17; rB ^= rB << 5;
      rC ^= rC << 13; rC ^= rC >>> 17; rC ^= rC << 5;
      const a = rA / 2147483648, b = rB / 2147483648, c = rC / 2147483648;
      nA[i] = a; nB[i] = b; nC[i] = c;
      sBrL = sBrL * 0.994 + a * 0.065; sBrR = sBrR * 0.994 + b * 0.065;
      brL[i] = sBrL; brR[i] = sBrR;
    }
    this.rngA = rA; this.rngB = rB; this.rngC = rC;
    s[E_SURF_BR_L] = sBrL > -1e-20 && sBrL < 1e-20 ? 0 : sBrL;
    s[E_SURF_BR_R] = sBrR > -1e-20 && sBrR < 1e-20 ? 0 : sBrR;

    const outDuck = Math.exp(-3.1 * tunnel);
    const inlandPan = -seaPan * 0.7;
    const spPan = seaPan * 0.85;
    const clampedSeaPan = spPan < -1 ? -1 : spPan > 1 ? 1 : spPan;

    const vs = this.vScratch;
    if (this.hasSurfSample) {
      vs[0] = 0.2 * outDuck * (1 - rain * 0.25) * (1 - town * 0.25); vs[1] = 1; vs[2] = clampedSeaPan;
      this.surfHandle = this.updateLoopVoice(this.surfHandle, 'surf_bed');
    }
    if (this.hasRainExt) {
      vs[0] = rain * (1 - cockpit * 0.88) * outDuck * 0.22; vs[1] = 1; vs[2] = 0;
      this.rainExtHandle = this.updateLoopVoice(this.rainExtHandle, 'rain_ext');
    }
    if (this.hasRainInt) {
      vs[0] = rain * cockpit * outDuck * 0.24; vs[1] = 1; vs[2] = 0;
      this.rainIntHandle = this.updateLoopVoice(this.rainIntHandle, 'rain_int');
    }
    if (this.hasCrickets) {
      const spF = 1 - speed / 32;
      vs[0] = (night + dusk * 0.2) * outDuck * (spF < 0 ? 0 : spF) * 0.2; vs[1] = 1; vs[2] = inlandPan;
      this.cricketsHandle = this.updateLoopVoice(this.cricketsHandle, 'night_crickets');
    }
    if (this.hasTownSample) {
      const spF = 1 - speed / 36;
      vs[0] = town * outDuck * (spF < 0 ? 0 : spF) * 0.16; vs[1] = 1; vs[2] = inlandPan * 0.6;
      this.townHandle = this.updateLoopVoice(this.townHandle, 'town_bed');
    }

    // Periodic coastal events (waves, gulls, foghorn, thunder, town bell)
    if (outDuck > 0.15) {
      s[E_WAVE_TMR] = s[E_WAVE_TMR]! - blockSec;
      if (s[E_WAVE_TMR]! <= 0) {
        s[E_WAVE_TMR] = 4.2 + ((nA[0]! + 1) * 0.5) * 3.8;
        s[E_WAVE_ENV] = 0.75 + ((nB[0]! + 1) * 0.5) * 0.25;
        if ((this.hasWave1 || this.hasWave2) && this.samples) {
          const id = s[E_WAVE_FLIP]! > 0.5 && this.hasWave2 ? 'wave_break_2' : this.hasWave1 ? 'wave_break_1' : 'wave_break_2';
          s[E_WAVE_FLIP] = 1 - s[E_WAVE_FLIP]!;
          this.playOptsOneShot.gain = 0.16 * outDuck;
          this.playOptsOneShot.rate = 0.92 + ((nA[1]! + 1) * 0.5) * 0.16;
          this.playOptsOneShot.pan = clampedSeaPan;
          this.samples.play(id, this.playOptsOneShot as PlaySampleOptions);
        }
      }
    }

    const gullElig = (gold + dusk * 0.55) * outDuck * (1 - rain) * (1 - night);
    if (gullElig > 0.2) {
      s[E_GULL_TMR] = s[E_GULL_TMR]! - blockSec;
      if (s[E_GULL_TMR]! <= 0) {
        s[E_GULL_TMR] = 5.5 + ((nB[1]! + 1) * 0.5) * 6.5;
        s[E_GULL_T] = 0.0001; s[E_GULL_DUR] = 0.52 + ((nA[2]! + 1) * 0.5) * 0.32;
        s[E_GULL_PITCH] = 0.92 + ((nB[2]! + 1) * 0.5) * 0.22;
        const gp = seaPan * (0.45 + ((nA[3]! + 1) * 0.5) * 0.45);
        s[E_GULL_PAN] = gp < -0.9 ? -0.9 : gp > 0.9 ? 0.9 : gp;
        if ((this.hasGull1 || this.hasGull2) && this.samples) {
          const id = s[E_GULL_FLIP]! > 0.5 && this.hasGull2 ? 'gulls_2' : this.hasGull1 ? 'gulls_1' : 'gulls_2';
          s[E_GULL_FLIP] = 1 - s[E_GULL_FLIP]!;
          this.playOptsOneShot.gain = 0.11 * gullElig;
          this.playOptsOneShot.rate = 0.94 + ((nA[4]! + 1) * 0.5) * 0.14;
          this.playOptsOneShot.pan = s[E_GULL_PAN]!;
          this.samples.play(id, this.playOptsOneShot as PlaySampleOptions);
        }
      }
    }

    if (fog > 0.3 && outDuck > 0.15) {
      s[E_FOG_TMR] = s[E_FOG_TMR]! - blockSec;
      if (s[E_FOG_TMR]! <= 0) {
        s[E_FOG_TMR] = 6.2 + ((nA[5]! + 1) * 0.5) * 2.2;
        s[E_FOG_T] = 0.0001; s[E_FOG_PH] = 0;
        if (this.hasFoghorn && this.samples) {
          const fp = seaPan * 0.72;
          this.playOptsOneShot.gain = 0.18 * outDuck;
          this.playOptsOneShot.rate = 0.98 + ((nB[5]! + 1) * 0.5) * 0.04;
          this.playOptsOneShot.pan = fp < -0.85 ? -0.85 : fp > 0.85 ? 0.85 : fp;
          this.samples.play('foghorn', this.playOptsOneShot as PlaySampleOptions);
        }
      }
    } else if (tgtFog < 0.05 && s[E_FOG_TMR]! > 0.6) {
      s[E_FOG_TMR] = 0.55;
    }

    if (rain > 0.3 && outDuck > 0.15) {
      s[E_THUN_TMR] = s[E_THUN_TMR]! - blockSec;
      if (s[E_THUN_TMR]! <= 0) {
        s[E_THUN_TMR] = 7.5 + ((nA[6]! + 1) * 0.5) * 8.0;
        s[E_THUN_T] = 0.0001; s[E_THUN_DUR] = 2.6 + ((nB[6]! + 1) * 0.5) * 1.4;
        s[E_THUN_PAN] = nA[7]! * 0.65;
        if ((this.hasThun1 || this.hasThun2) && this.samples) {
          const id = s[E_THUN_FLIP]! > 0.5 && this.hasThun2 ? 'thunder_2' : this.hasThun1 ? 'thunder_1' : 'thunder_2';
          s[E_THUN_FLIP] = 1 - s[E_THUN_FLIP]!;
          this.playOptsOneShot.gain = 0.22 * outDuck;
          this.playOptsOneShot.rate = 0.92 + ((nB[7]! + 1) * 0.5) * 0.16;
          this.playOptsOneShot.pan = s[E_THUN_PAN]!;
          this.samples.play(id, this.playOptsOneShot as PlaySampleOptions);
        }
      }
    }

    if (town > 0.45 && outDuck > 0.3 && speed < 22) {
      s[E_TOWN_BELL_TMR] = s[E_TOWN_BELL_TMR]! - blockSec;
      if (s[E_TOWN_BELL_TMR]! <= 0) {
        s[E_TOWN_BELL_TMR] = 5.5 + ((nB[8]! + 1) * 0.5) * 5.0;
        s[E_TOWN_BELL_ENV] = 0.7; s[E_TOWN_BELL_PH] = 0;
      }
    }
  }

  private renderCoastAndWeather(buses: BusBuffers, count: number): void {
    const s = this.st, invSr = this.invSr, blockSec = count * invSr;
    const seaPan = s[E_SEAPAN]!, tunnel = s[E_TUNNEL]!, prevTunnel = s[E_PREV_TUN]!;
    const town = s[E_TOWN]!, cockpit = s[E_COCKPIT]!, rain = s[E_RAIN]!;
    const outDuck = Math.exp(-3.1 * tunnel), prevOutDuck = Math.exp(-3.1 * prevTunnel);
    const duckStep = (outDuck - prevOutDuck) / count;
    const maxDuck = outDuck > prevOutDuck ? outDuck : prevOutDuck;
    const baseTime = s[E_TIME]!;
    s[E_TIME] = baseTime + blockSec;

    const outL = buses.ambience.left, outR = buses.ambience.right;
    const nA = this.nA, nB = this.nB, brL = this.brL, brR = this.brR;
    const t1 = this.t1, t2 = this.t2, t3 = this.t3, t4 = this.t4, aux = this.aux;
    const sp = seaPan * 0.76;
    const seaAng = ((sp < -0.76 ? -0.76 : sp > 0.76 ? 0.76 : sp) + 1) * (Math.PI * 0.25);
    const seaGL = Math.cos(seaAng) * 1.15, seaGR = Math.sin(seaAng) * 1.15;

    // 1. Multi-swell coastal surf + breaking waves
    const surfScale = (1 - rain * 0.22) * (1 - town * 0.34) * (this.hasSurfSample ? 0.42 : 1.0);
    if (surfScale * maxDuck > 1e-4) {
      this.surfLowL.processBlockTo(brL, t1, count); this.surfLowR.processBlockTo(brR, t2, count);
      this.surfFoamL.processBlockTo(nA, t3, count); this.surfFoamR.processBlockTo(nB, t4, count);
      let dck = prevOutDuck;
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        const tm = baseTime + i * invSr;
        const sw1 = Math.sin(tm * 0.92), p1 = sw1 > 0 ? sw1 : 0;
        const sw2 = Math.sin(tm * 0.61 + 1.8), p2 = sw2 > 0 ? sw2 : 0;
        const sw3 = Math.sin(tm * 1.34 + 3.4), p3 = sw3 > 0 ? sw3 : 0;
        const swell = (0.42 + 0.34 * p1 * p1 + 0.24 * p2 * p2 * p2) * dck * surfScale;
        const foam = 0.25 + 0.75 * p3 * p3;
        outL[i] = outL[i]! + (t1[i]! * 0.31 + t3[i]! * 0.015 * foam) * swell * seaGL;
        outR[i] = outR[i]! + (t2[i]! * 0.31 + t4[i]! * 0.015 * foam) * swell * seaGR;
      }
    }

    let waveEnv = s[E_WAVE_ENV]!;
    if (waveEnv > 1e-4 && outDuck > 1e-4) {
      for (let i = 0; i < count; i++) aux[i] = nA[i]! * 0.6 + nB[i]! * 0.4;
      this.waveCrashBp.processBlock(aux, count);
      const wScale = 0.095 * (this.hasWave1 || this.hasWave2 ? 0.3 : 1.0) * (1 - town * 0.34);
      const wDecay = this.waveDecay;
      let dck = prevOutDuck;
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        const v = aux[i]! * waveEnv * wScale * dck;
        outL[i] = outL[i]! + v * seaGL; outR[i] = outR[i]! + v * seaGR;
        waveEnv *= wDecay;
      }
      s[E_WAVE_ENV] = waveEnv > -1e-20 && waveEnv < 1e-20 ? 0 : waveEnv;
    }

    // 2. Expressive formant gull cry
    let gullT = s[E_GULL_T]!;
    if (gullT > 0) {
      const gullDur = s[E_GULL_DUR]!, gullPitch = s[E_GULL_PITCH]!, gullPan = s[E_GULL_PAN]!;
      let gullPh = s[E_GULL_PH]!, dck = prevOutDuck;
      const gScale = 0.06 * (this.hasGull1 || this.hasGull2 ? 0.2 : 1.0);
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        if (gullT > 0) {
          gullT += invSr;
          if (gullT >= gullDur) { gullT = 0; aux[i] = 0; }
          else {
            const u = gullT / gullDur;
            const env = Math.sin(u * Math.PI) * (u < 0.18 ? u / 0.18 : 1) * dck * gScale;
            const contour = u < 0.35 ? 1380 + (u / 0.35) * 670 : 2050 - ((u - 0.35) / 0.65) * 930;
            gullPh += contour * gullPitch * invSr; if (gullPh >= 1) gullPh -= 1;
            aux[i] = (Math.sin(gullPh * TWO_PI) * 0.65 + Math.sin(gullPh * TWO_PI * 2) * 0.28 + nA[i]! * 0.12) * env;
          }
        } else aux[i] = 0;
      }
      this.gullFormant.processBlock(aux, count);
      const gAng = (gullPan + 1) * (Math.PI * 0.25), gL = Math.cos(gAng), gR = Math.sin(gAng);
      for (let i = 0; i < count; i++) { outL[i] = outL[i]! + aux[i]! * gL; outR[i] = outR[i]! + aux[i]! * gR; }
      s[E_GULL_T] = gullT; s[E_GULL_PH] = gullPh;
    }

    // 3. Rain (bright exterior droplet wash vs. damped cockpit roof/windscreen patter)
    if (rain > 1e-4 && maxDuck > 1e-4) {
      const extShare = (1 - cockpit) * (this.hasRainExt ? 0.48 : 1.0) * rain;
      const cabShare = cockpit * (this.hasRainInt ? 0.52 : 1.0) * rain;
      const dropDecay = this.dropDecay, roofDecay = this.roofDecay;
      const dropProb = 95 * invSr, roofProb = 65 * invSr;

      if (extShare > 1e-4) {
        this.rainExtL.processBlockTo(nA, t1, count); this.rainExtR.processBlockTo(nB, t2, count);
        this.rainDropL.processBlockTo(nA, t3, count); this.rainDropR.processBlockTo(nB, t4, count);
        let dL = s[E_DROP_L]!, dR = s[E_DROP_R]!, dck = prevOutDuck;
        for (let i = 0; i < count; i++) {
          dck += duckStep;
          if ((nA[i]! + 1) * 0.5 < dropProb) dL = 0.55 + ((nB[i]! + 1) * 0.5) * 0.55;
          if ((nB[i]! + 1) * 0.5 < dropProb) dR = 0.55 + ((nA[i]! + 1) * 0.5) * 0.55;
          dL *= dropDecay; dR *= dropDecay;
          const g = extShare * dck;
          outL[i] = outL[i]! + (t1[i]! * 0.035 + t3[i]! * (0.008 + dL * 0.016)) * g;
          outR[i] = outR[i]! + (t2[i]! * 0.035 + t4[i]! * (0.008 + dR * 0.016)) * g;
        }
        s[E_DROP_L] = dL > -1e-20 && dL < 1e-20 ? 0 : dL;
        s[E_DROP_R] = dR > -1e-20 && dR < 1e-20 ? 0 : dR;
      }

      if (cabShare > 1e-4) {
        this.rainCabL.processBlockTo(nA, t1, count); this.rainCabR.processBlockTo(nB, t2, count);
        this.rainRoofL.processBlockTo(nB, t3, count); this.rainRoofR.processBlockTo(nA, t4, count);
        let rfL = s[E_ROOF_L]!, rfR = s[E_ROOF_R]!, dck = prevOutDuck;
        for (let i = 0; i < count; i++) {
          dck += duckStep;
          if ((nB[i]! + 1) * 0.5 < roofProb) rfL = 0.55 + ((nA[i]! + 1) * 0.5) * 0.65;
          if ((nA[i]! + 1) * 0.5 < roofProb) rfR = 0.55 + ((nB[i]! + 1) * 0.5) * 0.65;
          rfL *= roofDecay; rfR *= roofDecay;
          const g = cabShare * dck;
          outL[i] = outL[i]! + (t1[i]! * 0.16 + t3[i]! * rfL * 0.16) * g;
          outR[i] = outR[i]! + (t2[i]! * 0.16 + t4[i]! * rfR * 0.16) * g;
        }
        s[E_ROOF_L] = rfL > -1e-20 && rfL < 1e-20 ? 0 : rfL;
        s[E_ROOF_R] = rfR > -1e-20 && rfR < 1e-20 ? 0 : rfR;
      }
    }

    // 4. Distant rolling thunder
    let thunT = s[E_THUN_T]!;
    if (thunT > 0) {
      const thunDur = s[E_THUN_DUR]!, thunPan = s[E_THUN_PAN]!;
      const thScale = this.hasThun1 || this.hasThun2 ? 0.35 : 1.0;
      for (let i = 0; i < count; i++) aux[i] = brL[i]! + nA[i]! * 0.5;
      this.thunSub.processBlockTo(aux, t1, count); this.thunCrack.processBlockTo(nB, t2, count);
      const tAng = (thunPan + 1) * (Math.PI * 0.25), tGL = Math.cos(tAng), tGR = Math.sin(tAng);
      let dck = prevOutDuck;
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        if (thunT > 0) {
          thunT += invSr;
          if (thunT >= thunDur) thunT = 0;
          else {
            const u = thunT / thunDur;
            const env = (u < 0.06 ? u / 0.06 : 1) * Math.pow(1 - u, 1.8) * (0.65 + 0.35 * Math.sin(u * 17.5) * Math.cos(u * 7.2)) * dck * thScale;
            const crackEnv = u < 0.18 ? (1 - u / 0.18) * env : 0;
            const v = t1[i]! * 0.6 * env + t2[i]! * 0.14 * crackEnv;
            outL[i] = outL[i]! + v * tGL; outR[i] = outR[i]! + v * tGR;
          }
        }
      }
      s[E_THUN_T] = thunT;
    }

    // 5. Distant coastal foghorn (172 Hz fundamental in 140-220 Hz; muted when real foghorn sample plays)
    let fogT = s[E_FOG_T]!;
    if (fogT > 0) {
      let fogPh = s[E_FOG_PH]!, dck = prevOutDuck;
      const fScale = this.hasFoghorn ? 0 : 0.15;
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        if (fogT > 0) {
          fogT += invSr;
          if (fogT >= 2.6) { fogT = 0; aux[i] = 0; }
          else if (fScale > 0) {
            const u = fogT / 2.6;
            const env = (u < 0.14 ? u / 0.14 : u > 0.72 ? (1 - u) / 0.28 : 1.0) * dck * fScale;
            fogPh += (175 - 5 * u * u) * invSr; if (fogPh >= 1) fogPh -= 1;
            aux[i] = (Math.sin(fogPh * TWO_PI) * 0.72 + Math.sin(fogPh * TWO_PI * 2) * 0.22 +
              Math.sin(fogPh * TWO_PI * 3) * 0.08 + nA[i]! * 0.025) * env;
          } else aux[i] = 0;
        } else aux[i] = 0;
      }
      if (fScale > 0) {
        this.fogHornBp.processBlock(aux, count);
        for (let i = 0; i < count; i++) { outL[i] = outL[i]! + aux[i]! * seaGL; outR[i] = outR[i]! + aux[i]! * seaGR; }
      }
      s[E_FOG_T] = fogT; s[E_FOG_PH] = fogPh;
    }
  }

  private renderNightTownTunnel(buses: BusBuffers, count: number): void {
    const s = this.st, invSr = this.invSr;
    const seaPan = s[E_SEAPAN]!, tunnel = s[E_TUNNEL]!, prevTunnel = s[E_PREV_TUN]!;
    const town = s[E_TOWN]!, speed = s[E_SPEED]!, night = s[E_NIGHT]!, dusk = s[E_DUSK]!;
    const outDuck = Math.exp(-3.1 * tunnel), prevOutDuck = Math.exp(-3.1 * prevTunnel);
    const duckStep = (outDuck - prevOutDuck) / count;
    const maxDuck = outDuck > prevOutDuck ? outDuck : prevOutDuck;
    const baseTime = s[E_TIME]! - count * invSr;
    const outL = buses.ambience.left, outR = buses.ambience.right;
    const nA = this.nA, nB = this.nB, nC = this.nC, t1 = this.t1, t2 = this.t2, aux = this.aux;

    // 6. Night crickets (3.5-6.5 kHz chorus on inland side; yields cleanly to real night_crickets sample when loaded)
    const spCrk = 1 - speed / 34;
    const crkBase = (night + dusk * 0.2) * (spCrk < 0 ? 0 : spCrk) * (this.hasCrickets ? 0 : 1.0);
    if (crkBase * maxDuck > 1e-4) {
      this.crkBandL.processBlockTo(nC, t1, count); this.crkBandR.processBlockTo(nB, t2, count);
      let ph1 = s[E_CRK_PH1]!, ph2 = s[E_CRK_PH2]!, ph3 = s[E_CRK_PH3]!, dck = prevOutDuck;
      const ip = -seaPan * 0.62;
      const inAng = ((ip < -0.65 ? -0.65 : ip > 0.65 ? 0.65 : ip) + 1) * (Math.PI * 0.25);
      const inL = 0.35 + Math.cos(inAng) * 0.85, inR = 0.35 + Math.sin(inAng) * 0.85;
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        const tm = baseTime + i * invSr;
        ph1 += (4380 + nA[i]! * 28) * invSr; if (ph1 >= 1) ph1 -= 1;
        ph2 += (4950 + nB[i]! * 32) * invSr; if (ph2 >= 1) ph2 -= 1;
        ph3 += (5520 + nC[i]! * 36) * invSr; if (ph3 >= 1) ph3 -= 1;
        const c1Cyc = (tm * 1.35) % 1, s1 = c1Cyc < 0.38 ? Math.sin(c1Cyc * Math.PI * 22) : 0, c1G = s1 > 0 ? s1 * s1 * s1 : 0;
        const c2Cyc = (tm * 1.12 + 0.37) % 1, s2 = c2Cyc < 0.42 ? Math.sin(c2Cyc * Math.PI * 19) : 0, c2G = s2 > 0 ? s2 * s2 * s2 : 0;
        const c3Cyc = (tm * 1.62 + 0.71) % 1, s3 = c3Cyc < 0.34 ? Math.sin(c3Cyc * Math.PI * 24) : 0, c3G = s3 > 0 ? s3 * s3 * s3 : 0;
        const c1 = Math.sin(ph1 * TWO_PI) * c1G, c2 = Math.sin(ph2 * TWO_PI) * c2G, c3 = Math.sin(ph3 * TWO_PI) * c3G;
        const m12 = c1G > c2G ? c1G : c2G;
        const chorusEnv = 0.2 + 0.8 * (m12 > c3G ? m12 : c3G);
        const g = crkBase * dck;
        outL[i] = outL[i]! + (c1 * 0.026 + c2 * 0.022 + c3 * 0.018 + t1[i]! * 0.05 * chorusEnv) * g * inL;
        outR[i] = outR[i]! + (c1 * 0.018 + c2 * 0.026 + c3 * 0.022 + t2[i]! * 0.05 * chorusEnv) * g * inR;
      }
      s[E_CRK_PH1] = ph1; s[E_CRK_PH2] = ph2; s[E_CRK_PH3] = ph3;
    }

    // 7. Coast town & petrol station bed (env.town from townWeight)
    const spTwn = 1 - speed / 38;
    const townBase = town * (spTwn < 0 ? 0 : spTwn);
    if (townBase * maxDuck > 1e-4) {
      for (let i = 0; i < count; i++) aux[i] = nC[i]! * 0.7 + nB[i]! * 0.3;
      this.townBedL.processBlockTo(nC, t1, count); this.townBedR.processBlockTo(aux, t2, count);
      const tp = -seaPan * 0.5;
      const tAng = ((tp < -0.55 ? -0.55 : tp > 0.55 ? 0.55 : tp) + 1) * (Math.PI * 0.25);
      const tGL = 0.45 + Math.cos(tAng) * 0.7, tGR = 0.45 + Math.sin(tAng) * 0.7;
      let tHum = s[E_TOWN_HUM]!, bellEnv = s[E_TOWN_BELL_ENV]!, bellPh = s[E_TOWN_BELL_PH]!, dck = prevOutDuck;
      const bellDecay = this.bellDecay;
      for (let i = 0; i < count; i++) {
        dck += duckStep;
        const tm = baseTime + i * invSr;
        tHum += 120 * invSr; if (tHum >= 1) tHum -= 1;
        const murL = 0.84 + 0.16 * Math.sin(tm * 0.68 + 0.5) * Math.cos(tm * 1.41);
        const murR = 0.84 + 0.16 * Math.cos(tm * 0.83 + 1.2) * Math.sin(tm * 1.19);
        const g = townBase * dck;
        outL[i] = outL[i]! + (t1[i]! * 0.38 * murL + Math.sin(tHum * TWO_PI) * 0.004) * g * tGL;
        outR[i] = outR[i]! + (t2[i]! * 0.36 * murR + Math.sin(tHum * TWO_PI * 2) * 0.003) * g * tGR;
        if (bellEnv > 1e-4) {
          bellPh += 660 * invSr; if (bellPh >= 1) bellPh -= 1;
          const bl = (Math.sin(bellPh * TWO_PI) + 0.35 * Math.sin(bellPh * TWO_PI * 2.75)) * bellEnv * 0.02 * g;
          outL[i] = outL[i]! + bl * Math.cos(tAng); outR[i] = outR[i]! + bl * Math.sin(tAng);
          bellEnv *= bellDecay;
        }
      }
      s[E_TOWN_HUM] = tHum; s[E_TOWN_BELL_PH] = bellPh;
      s[E_TOWN_BELL_ENV] = bellEnv > -1e-20 && bellEnv < 1e-20 ? 0 : bellEnv;
    }

    // 8. Subtle tunnel concrete-bore air / jet-fan hum
    if (tunnel > 0.01 || prevTunnel > 0.01) {
      for (let i = 0; i < count; i++) aux[i] = (nA[i]! + nB[i]!) * 0.5;
      this.tunnelAirLp.processBlock(aux, count);
      let thPh = s[E_TUN_HUM_PH]!, tn = prevTunnel;
      const tunStep = (tunnel - prevTunnel) / count;
      for (let i = 0; i < count; i++) {
        tn += tunStep; thPh += 92 * invSr; if (thPh >= 1) thPh -= 1;
        const air = (aux[i]! * 0.028 + Math.sin(thPh * TWO_PI) * 0.005) * tn;
        outL[i] = outL[i]! + air; outR[i] = outR[i]! + air;
      }
      s[E_TUN_HUM_PH] = thPh;
    }
  }

  render(buses: BusBuffers, frame: AudioFrame, count: number): void {
    this.ensureCapacity(count);
    this.syncSamples();
    this.updateEnvControls(frame, count);
    this.renderCoastAndWeather(buses, count);
    this.renderNightTownTunnel(buses, count);
    this.events.render(buses, frame, count);
  }
}
