/**
 * Discrete crashes (barrier, light/heavy vehicle, granular glass shatter),
 * sharp-bend ADAS warnings (tight vs. severe), speed traps, races, pursuit stings,
 * near-miss/achievement chimes, and UI/paint/photo shutter cues.
 * Zero steady-state allocations in render().
 */

import { isSubnormalNumber, SmoothedBiquad } from '../dsp/primitives';
import type { PlaySampleOptions, SamplePlayer } from '../samples/player';
import type { AudioEvent, AudioFrame, BusBuffers, SoundModule } from '../types';

const TWO_PI = Math.PI * 2;
const MAX_TONES = 8;

// Tone slots: [0]:active, [1]:t, [2]:delay, [3]:dur, [4]:fStart, [5]:fEnd, [6]:gain, [7]:pan, [8]:phase, [9]:timbre
// timbre: 0=chime(warm), 1=urgent(ADAS), 2=bell, 3=brass/stab, 4=tick
const T_STRIDE = 10;

// Crash & noise state:
// [0]:thudEnv, [1]:thudPh, [2]:thudF, [3]:crunchEnv, [4]:pan,
// [5]:glassEnv, [6]:glassT, [7]:glassNext, [8]:glassShardEnv, [9]:glassShardPh, [10]:glassShardHz,
// [11]:sprayEnv, [12]:shutterT, [13]:shutterStage
const X_LEN = 14;

export class EventsDsp implements SoundModule {
  private readonly samples?: SamplePlayer;
  private readonly tones = new Float64Array(MAX_TONES * T_STRIDE);
  private readonly xSt = new Float64Array(X_LEN);

  private readonly crunchBp1: SmoothedBiquad;
  private readonly crunchBp2: SmoothedBiquad;
  private readonly glassBp: SmoothedBiquad;
  private readonly sprayBp: SmoothedBiquad;
  private readonly shutterBp: SmoothedBiquad;

  private bufSize = 0;
  private nBuf!: Float32Array;
  private tmp1!: Float32Array;
  private tmp2!: Float32Array;
  private rng = 0x91e10da5 | 1;

  private readonly playOpts: { bus: 'impact' | 'ui'; gain: number; rate: number; pan: number; loop: boolean; priority: number };
  private readonly invSr: number;
  private readonly thudDecay: number;
  private readonly crunchDecay: number;
  private readonly glassDecay: number;
  private readonly shardDecay: number;
  private readonly sprayDecay: number;

  constructor(sampleRate: number, samples?: SamplePlayer, initialBlockSize = 128) {
    this.samples = samples;
    this.invSr = 1 / sampleRate;
    this.thudDecay = Math.exp(-1 / (0.09 * sampleRate));
    this.crunchDecay = Math.exp(-1 / (0.14 * sampleRate));
    this.glassDecay = Math.exp(-1 / (0.28 * sampleRate));
    this.shardDecay = Math.exp(-1 / (0.016 * sampleRate));
    this.sprayDecay = Math.exp(-1 / (0.16 * sampleRate));

    this.crunchBp1 = new SmoothedBiquad('bandpass', sampleRate, 440, 1.4, 0, 0.015);
    this.crunchBp2 = new SmoothedBiquad('bandpass', sampleRate, 1680, 1.8, 0, 0.015);
    this.glassBp = new SmoothedBiquad('bandpass', sampleRate, 5400, 1.3, 0, 0.015);
    this.sprayBp = new SmoothedBiquad('bandpass', sampleRate, 4600, 1.1, 0, 0.015);
    this.shutterBp = new SmoothedBiquad('bandpass', sampleRate, 1850, 1.2, 0, 0.01);

    this.playOpts = { bus: 'impact', gain: 0.4, rate: 1, pan: 0, loop: false, priority: 100 };
    this.ensureCapacity(initialBlockSize);
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufSize) return;
    this.bufSize = n;
    this.nBuf = new Float32Array(n);
    this.tmp1 = new Float32Array(n);
    this.tmp2 = new Float32Array(n);
  }

  setFrame(_frame: AudioFrame): void {}

  reset(): void {
    this.tones.fill(0);
    this.xSt.fill(0);
    this.crunchBp1.reset();
    this.crunchBp2.reset();
    this.glassBp.reset();
    this.sprayBp.reset();
    this.shutterBp.reset();
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < this.xSt.length; i++) if (isSubnormalNumber(this.xSt[i]!)) return true;
    return (
      this.crunchBp1.hasSubnormalState() ||
      this.crunchBp2.hasSubnormalState() ||
      this.glassBp.hasSubnormalState() ||
      this.sprayBp.hasSubnormalState() ||
      this.shutterBp.hasSubnormalState()
    );
  }

  private spawnTone(
    delay: number, dur: number, fStart: number, fEnd: number, gain: number, pan: number, timbre: number,
  ): void {
    const t = this.tones;
    let slot = -1;
    let oldestT = -1;
    let oldestSlot = 0;
    for (let i = 0; i < MAX_TONES; i++) {
      const off = i * T_STRIDE;
      if (t[off] === 0) { slot = i; break; }
      if (t[off + 1]! > oldestT) { oldestT = t[off + 1]!; oldestSlot = i; }
    }
    if (slot === -1) slot = oldestSlot;
    const off = slot * T_STRIDE;
    t[off] = 1;
    t[off + 1] = 0;
    t[off + 2] = delay;
    t[off + 3] = dur;
    t[off + 4] = fStart;
    t[off + 5] = fEnd;
    t[off + 6] = gain;
    t[off + 7] = pan < -1 ? -1 : pan > 1 ? 1 : pan;
    t[off + 8] = 0;
    t[off + 9] = timbre;
  }

  private playSample(id: string, bus: 'impact' | 'ui', gain: number, rate: number, pan: number): boolean {
    if (!this.samples?.hasSample(id)) return false;
    this.playOpts.bus = bus;
    this.playOpts.gain = gain;
    this.playOpts.rate = rate;
    this.playOpts.pan = pan;
    return this.samples.play(id, this.playOpts as PlaySampleOptions) >= 64;
  }

  handleEvent(event: AudioEvent): void {
    const x = this.xSt;
    switch (event.type) {
      case 'barrierImpact': {
        const sp = event.speed - event.speed === 0 ? event.speed : 10;
        const norm = sp / 30 > 1 ? 1 : sp / 30 < 0.15 ? 0.15 : sp / 30;
        const pan = event.side * 0.62;
        const hasSmp = this.playSample('barrier_hit', 'impact', 0.35 + norm * 0.45, 0.92 + norm * 0.16, pan);
        const dspScale = hasSmp ? 0.55 : 1.0;
        x[0] = Math.max(x[0]!, (0.28 + norm * 0.58) * dspScale);
        x[1] = 0;
        x[2] = 108;
        x[3] = Math.max(x[3]!, (0.24 + norm * 0.55) * dspScale);
        x[4] = pan;
        break;
      }
      case 'vehicleCrash': {
        const sp = event.speed - event.speed === 0 ? event.speed : 10;
        const norm = sp / 28 > 1 ? 1 : sp / 28 < 0.1 ? 0.1 : sp / 28;
        const heavy = event.heavy;
        const smpId = heavy ? 'crash_heavy_1' : 'crash_light';
        const hasSmp = this.playSample(smpId, 'impact', heavy ? 0.68 : 0.24, heavy ? 0.95 : 1.05, 0);
        const dspScale = hasSmp ? 0.55 : 1.0;
        const mag = heavy ? (0.72 + norm * 0.45) : (0.16 + norm * 0.14);
        x[0] = Math.max(x[0]!, mag * dspScale);
        x[1] = 0;
        x[2] = heavy ? 96 : 132;
        x[3] = Math.max(x[3]!, (heavy ? mag * 1.15 : mag * 0.72) * dspScale);
        x[4] = 0;
        if (event.glass) {
          const gId = heavy ? 'glass_shatter' : 'glass_crack';
          const hasGlass = this.playSample(gId, 'impact', heavy ? 0.48 : 0.26, 1.0, 0);
          x[5] = Math.max(x[5]!, hasGlass ? 0.3 : 0.85);
          x[6] = 0;
          x[7] = 0;
        }
        break;
      }
      case 'bendAhead': {
        if (event.grade === 'tight') {
          // Single crisp ADAS cockpit chime panned toward bend direction (>= 3 dB ILD)
          this.spawnTone(0, 0.14, 880, 880, 0.18, event.direction * 0.62, 1);
        } else {
          // Severe: 2 urgent chimes within 300 ms (0 ms & 150 ms), >= 3 dB louder than tight
          const pan = event.direction * 0.74;
          this.spawnTone(0, 0.105, 1175, 1175, 0.34, pan, 1);
          this.spawnTone(0.15, 0.12, 1397, 1397, 0.36, pan, 1);
        }
        break;
      }
      case 'speedTrap': {
        // High-tech camera flash glass ping + overlapping harmonic fifth for new record
        this.spawnTone(0, 0.14, 1480, 1480, 0.18, 0, 2);
        if (event.record) {
          this.spawnTone(0.055, 0.28, 659.25, 659.25, 0.15, -0.25, 2);
          this.spawnTone(0.11, 0.34, 987.77, 987.77, 0.17, 0.25, 2);
          this.spawnTone(0.165, 0.42, 1318.5, 1318.5, 0.19, 0, 2);
        }
        break;
      }
      case 'race': {
        if (event.cue === 'beep') {
          this.spawnTone(0, 0.14, 660, 660, 0.24, 0, 1);
        } else if (event.cue === 'go') {
          this.spawnTone(0, 0.3, 1320, 1320, 0.3, 0, 1);
          this.spawnTone(0, 0.24, 660, 660, 0.14, 0, 0);
        } else if (event.cue === 'win') {
          // Warm overlapping major-9th glass-bell flourish
          this.spawnTone(0, 0.42, 523.25, 523.25, 0.16, -0.3, 2);
          this.spawnTone(0.06, 0.45, 783.99, 783.99, 0.18, 0.3, 2);
          this.spawnTone(0.12, 0.5, 987.77, 987.77, 0.16, -0.15, 2);
          this.spawnTone(0.18, 0.58, 1174.66, 1174.66, 0.2, 0.15, 2);
        } else {
          this.spawnTone(0, 0.3, 392, 370, 0.17, -0.15, 0);
          this.spawnTone(0.14, 0.42, 293.66, 261.63, 0.18, 0.15, 0);
        }
        break;
      }
      case 'pursuit': {
        if (event.cue === 'wanted') {
          // Dark cinematic sub-pulse tension swell scaled by wanted level
          const lvl = event.level ?? 1;
          const sub = 98 + lvl * 8;
          this.spawnTone(0, 0.36, sub * 1.18, sub * 0.85, 0.28, 0, 3);
          this.spawnTone(0.04, 0.28, sub * 3.0, sub * 2.85, 0.11, -0.3, 2);
          this.spawnTone(0.08, 0.32, sub * 4.5, sub * 4.2, 0.08, 0.3, 2);
        } else if (event.cue === 'escaped') {
          // Calm warm resolving shimmer chord
          this.spawnTone(0, 0.44, 293.66, 293.66, 0.16, -0.25, 2);
          this.spawnTone(0.08, 0.48, 440, 440, 0.17, 0.25, 2);
          this.spawnTone(0.16, 0.56, 587.33, 587.33, 0.18, 0, 2);
        } else {
          this.spawnTone(0, 0.42, 130, 58, 0.36, 0, 3);
          this.spawnTone(0.1, 0.38, 220, 165, 0.16, 0, 3);
        }
        break;
      }
      case 'score': {
        if (event.cue === 'nearMiss') {
          // Crisp glassy micro-shimmer (unobtrusive, non-arcade)
          this.spawnTone(0, 0.11, 987.77, 1174.66, 0.12, 0, 2);
        } else {
          // Luxurious overlapping automotive bell fifth
          this.spawnTone(0, 0.38, 587.33, 587.33, 0.16, -0.28, 2);
          this.spawnTone(0.075, 0.48, 880, 880, 0.2, 0.28, 2);
        }
        break;
      }
      case 'ui': {
        if (event.cue === 'hover') {
          if (!this.playSample('ui_hover', 'ui', 0.16, 1, 0)) {
            this.spawnTone(0, 0.025, 1850, 1400, 0.12, 0, 4);
          }
        } else if (event.cue === 'click') {
          if (!this.playSample('ui_click', 'ui', 0.26, 1, 0)) {
            this.spawnTone(0, 0.032, 1180, 720, 0.16, 0, 4);
          }
        } else if (event.cue === 'paint') {
          if (!this.playSample('paint_spray', 'ui', 0.28, 1, 0)) {
            x[11] = 1.0;
          }
        } else if (event.cue === 'carStart') {
          this.spawnTone(0, 0.04, 720, 480, 0.18, 0, 4);
          this.spawnTone(0.055, 0.09, 240, 380, 0.16, 0, 3);
        } else if (event.cue === 'photoShutter') {
          if (!this.playSample('photo_shutter', 'ui', 0.32, 1, 0)) {
            x[12] = 0.0001;
            x[13] = 1;
          }
        }
        break;
      }
      default:
        break;
    }
  }

  render(buses: BusBuffers, _frame: AudioFrame, count: number): void {
    this.ensureCapacity(count);
    const invSr = this.invSr;
    const x = this.xSt;
    const impL = buses.impact.left, impR = buses.impact.right;
    const uiL = buses.ui.left, uiR = buses.ui.right;

    // Generate noise only if any noise-driven event is active
    const needNoise = x[3]! > 1e-4 || x[5]! > 1e-4 || x[11]! > 1e-4 || x[12]! > 0;
    const nBuf = this.nBuf, t1 = this.tmp1, t2 = this.tmp2;
    if (needNoise) {
      let r = this.rng;
      for (let i = 0; i < count; i++) {
        r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
        nBuf[i] = r / 2147483648;
      }
      this.rng = r;
    }

    // 1. Impact thud + multi-band metal crumple
    let thudEnv = x[0]!, crunchEnv = x[3]!;
    if (thudEnv > 1e-4 || crunchEnv > 1e-4) {
      let thPh = x[1]!, thF = x[2]!;
      const pan = x[4]!;
      const ang = (pan + 1) * (Math.PI * 0.25);
      const pL = Math.cos(ang) * Math.SQRT2, pR = Math.sin(ang) * Math.SQRT2;
      const tDec = this.thudDecay, cDec = this.crunchDecay;

      if (crunchEnv > 1e-4) {
        this.crunchBp1.processBlockTo(nBuf, t1, count);
        this.crunchBp2.processBlockTo(nBuf, t2, count);
      }
      for (let i = 0; i < count; i++) {
        let v = 0;
        if (thudEnv > 1e-4) {
          thF = 42 + (thF - 42) * 0.9985;
          thPh += thF * invSr; if (thPh >= 1) thPh -= 1;
          v += Math.tanh(Math.sin(thPh * TWO_PI) * 1.6) * thudEnv * 0.65;
          thudEnv *= tDec;
        }
        if (crunchEnv > 1e-4) {
          v += (t1[i]! * 0.58 + t2[i]! * 0.42) * crunchEnv * 0.95;
          crunchEnv *= cDec;
        }
        impL[i] = impL[i]! + v * pL;
        impR[i] = impR[i]! + v * pR;
      }
      x[0] = thudEnv > -1e-20 && thudEnv < 1e-20 ? 0 : thudEnv;
      x[1] = thPh; x[2] = thF;
      x[3] = crunchEnv > -1e-20 && crunchEnv < 1e-20 ? 0 : crunchEnv;
    }

    // 2. Granular glass shatter debris (rapid high-freq shards + crackle, NOT wind chimes)
    let glassEnv = x[5]!;
    if (glassEnv > 1e-4) {
      this.glassBp.processBlockTo(nBuf, t1, count);
      let gT = x[6]!, gNext = x[7]!, shEnv = x[8]!, shPh = x[9]!, shHz = x[10]!;
      const gDec = this.glassDecay, shDec = this.shardDecay;
      for (let i = 0; i < count; i++) {
        gT += invSr;
        if (gT >= gNext) {
          gNext = gT + 0.004 + ((nBuf[i]! + 1) * 0.5) * 0.014;
          shEnv = glassEnv * (0.4 + ((nBuf[i]! + 1) * 0.5) * 0.6);
          shHz = 3200 + ((nBuf[i]! + 1) * 0.5) * 5200;
        }
        shPh += shHz * invSr; if (shPh >= 1) shPh -= 1;
        const shard = Math.sin(shPh * TWO_PI) * shEnv * 0.14;
        const crackle = t1[i]! * glassEnv * 0.55;
        const v = shard + crackle;
        impL[i] = impL[i]! + v * 1.05;
        impR[i] = impR[i]! + v * 0.95;
        glassEnv *= gDec;
        shEnv *= shDec;
      }
      x[5] = glassEnv > -1e-20 && glassEnv < 1e-20 ? 0 : glassEnv;
      x[6] = gT; x[7] = gNext;
      x[8] = shEnv > -1e-20 && shEnv < 1e-20 ? 0 : shEnv;
      x[9] = shPh; x[10] = shHz;
    }

    // 3. Paint aerosol spray fallback (ui bus)
    let sprayEnv = x[11]!;
    if (sprayEnv > 1e-4) {
      this.sprayBp.processBlockTo(nBuf, t1, count);
      const spDec = this.sprayDecay;
      for (let i = 0; i < count; i++) {
        const v = t1[i]! * sprayEnv * 0.24;
        uiL[i] = uiL[i]! + v; uiR[i] = uiR[i]! + v;
        sprayEnv *= spDec;
      }
      x[11] = sprayEnv > -1e-20 && sprayEnv < 1e-20 ? 0 : sprayEnv;
    }

    // 4. DSLR photo shutter fallback (2-stage mirror slap + curtain click)
    let shT = x[12]!;
    if (shT > 0) {
      this.shutterBp.processBlockTo(nBuf, t1, count);
      for (let i = 0; i < count; i++) {
        if (shT > 0) {
          shT += invSr;
          let env = 0;
          if (shT < 0.018) env = Math.exp(-shT * 180);
          else if (shT >= 0.042 && shT < 0.068) env = Math.exp(-(shT - 0.042) * 160) * 0.85;
          else if (shT >= 0.07) shT = 0;
          if (env > 1e-4) {
            const v = t1[i]! * env * 0.42;
            uiL[i] = uiL[i]! + v; uiR[i] = uiR[i]! + v;
          }
        }
      }
      x[12] = shT;
    }

    // 5. Polyphonic UI / ADAS / race / pursuit / score tones (ui bus)
    const tones = this.tones;
    for (let slot = 0; slot < MAX_TONES; slot++) {
      const off = slot * T_STRIDE;
      if (tones[off] === 0) continue;
      let t = tones[off + 1]!;
      const delay = tones[off + 2]!;
      const dur = tones[off + 3]!;
      const f0 = tones[off + 4]!;
      const f1 = tones[off + 5]!;
      const gain = tones[off + 6]!;
      const pan = tones[off + 7]!;
      let ph = tones[off + 8]!;
      const timbre = tones[off + 9]!;
      const ang = (pan + 1) * (Math.PI * 0.25);
      const gL = Math.cos(ang) * Math.SQRT2, gR = Math.sin(ang) * Math.SQRT2;

      for (let i = 0; i < count; i++) {
        t += invSr;
        if (t < delay) continue;
        const localT = t - delay;
        if (localT >= dur) { tones[off] = 0; break; }
        const u = localT / dur;
        const atk = localT < 0.006 ? localT / 0.006 : 1;
        const rel = timbre === 2 ? Math.exp(-u * 4.8) : timbre === 4 ? Math.exp(-u * 6.0) : timbre === 3 ? Math.exp(-u * 3.2) : Math.exp(-u * 3.6) * (1 - u * 0.25);
        const freq = f0 + (f1 - f0) * u;
        ph += freq * invSr; if (ph >= 1) ph -= 1;

        let wave = Math.sin(ph * TWO_PI);
        if (timbre === 1) {
          // Clean modern automotive ADAS chime (warm fundamental + soft 2nd harmonic)
          wave = wave * 0.82 + Math.sin(ph * TWO_PI * 2) * 0.15 + Math.sin(ph * TWO_PI * 3) * 0.03;
        } else if (timbre === 2) {
          // Silky glass/marimba bell with fast-decaying upper harmonic bloom
          const hiDecay = Math.exp(-u * 9.0);
          wave = wave * 0.78 + Math.sin(ph * TWO_PI * 2) * (0.16 * hiDecay) + Math.sin(ph * TWO_PI * 2.996) * (0.09 * hiDecay);
        } else if (timbre === 3) {
          // Dark cinematic sub-brass swell (warm low weight, not buzzy)
          wave = Math.tanh((wave * 0.82 + Math.sin(ph * TWO_PI * 2) * 0.22) * 1.25);
        }
        const sOut = wave * atk * rel * gain;
        uiL[i] = uiL[i]! + sOut * gL;
        uiR[i] = uiR[i]! + sOut * gR;
      }
      tones[off + 1] = t;
      tones[off + 8] = ph;
    }
  }
}
