/**
 * Spatialised 6-voice traffic DSP (four, eight, diesel, truck, bus, bike, supercar),
 * true curved-road Doppler via SpatialProcessor, horns, truck/bus air brakes, and pass-by whooshes.
 * Zero steady-state allocations in render().
 */

import type { EngineKind } from '../../traffic/specs';
import { roadHeading } from '../../world/road';
import { isSubnormalNumber, SmoothedBiquad } from '../dsp/primitives';
import { SpatialProcessor } from '../dsp/spatial';
import type { PlaySampleOptions, SamplePlayer } from '../samples/player';
import type {
  AudioEvent,
  AudioFrame,
  BusBuffers,
  ListenerState,
  SoundModule,
  TrafficAudioVoice,
  Vec3,
} from '../types';

export const MAX_TRAFFIC_VOICES = 6;
const TWO_PI = Math.PI * 2;

export type TrafficKind = TrafficAudioVoice['kind'];

/** Map real src/traffic/specs.ts vehicle id & engine kind to TrafficAudioVoice['kind']. */
export function trafficKindFromSpec(specId: string, engine: EngineKind): TrafficKind {
  if (specId === 'semi' || specId === 'boxtruck' || specId === 'tanker' || specId === 'towtruck') return 'truck';
  if (specId === 'bus') return 'bus';
  if (engine === 'bike') return 'bike';
  if (specId === 'patrol' || specId === 'hellcat') return 'eight';
  if (specId === '720s' || specId === 'revuelto') return 'supercar';
  if (engine === 'sports' || specId === 'jesko' || specId === '765lt' || specId === 'nevera' || specId === 'gt3rs' || specId === 'f296' || specId === 'supra'
    || specId === 'czinger' || specId === 'valkyrie' || specId === '918' || specId === 'laferrari' || specId === 'huayra' || specId === 'rb19' || specId === 'm4gt3') return 'supercar';
  if (engine === 'eight') return 'eight';
  if (engine === 'diesel') return 'diesel';
  return 'four';
}

/** True world-space velocity along Coastline's curved road heading at `s` (`z = -s`). */
export function curvedRoadVelocity(s: number, speed: number, dir: 1 | -1): [number, number, number] {
  const h = roadHeading(s);
  const v = speed * dir;
  return [Math.sin(h) * v, 0, -Math.cos(h) * v];
}

interface KindProfile {
  readonly idleRpm: number;
  readonly spanRpm: number;
  readonly firingsPerRev: number;
  readonly rumble: number;
  readonly grit: number;
  readonly cutoffHz: number;
  readonly tyreScale: number;
  readonly hornHz: number;
  readonly hornRatio: number;
  readonly dRef: number;
  readonly gain: number;
}

const PROFILES: Record<TrafficKind, KindProfile> = {
  four: { idleRpm: 1100, spanRpm: 2300, firingsPerRev: 2, rumble: 0.14, grit: 0.28, cutoffHz: 860, tyreScale: 0.16, hornHz: 410, hornRatio: 1.25, dRef: 8, gain: 0.26 },
  eight: { idleRpm: 800, spanRpm: 1900, firingsPerRev: 4, rumble: 0.72, grit: 0.34, cutoffHz: 720, tyreScale: 0.18, hornHz: 335, hornRatio: 1.26, dRef: 9, gain: 0.3 },
  diesel: { idleRpm: 850, spanRpm: 1500, firingsPerRev: 2, rumble: 0.42, grit: 0.85, cutoffHz: 1050, tyreScale: 0.19, hornHz: 320, hornRatio: 1.24, dRef: 9, gain: 0.28 },
  truck: { idleRpm: 680, spanRpm: 1200, firingsPerRev: 3, rumble: 0.85, grit: 0.95, cutoffHz: 620, tyreScale: 0.26, hornHz: 182, hornRatio: 1.21, dRef: 12, gain: 0.36 },
  bus: { idleRpm: 720, spanRpm: 1250, firingsPerRev: 3, rumble: 0.65, grit: 0.72, cutoffHz: 560, tyreScale: 0.24, hornHz: 205, hornRatio: 1.22, dRef: 11, gain: 0.34 },
  bike: { idleRpm: 2600, spanRpm: 5200, firingsPerRev: 2, rumble: 0.06, grit: 0.32, cutoffHz: 2400, tyreScale: 0.09, hornHz: 545, hornRatio: 1.24, dRef: 8, gain: 0.24 },
  supercar: { idleRpm: 1500, spanRpm: 3800, firingsPerRev: 4, rumble: 0.25, grit: 0.38, cutoffHz: 2100, tyreScale: 0.17, hornHz: 475, hornRatio: 1.25, dRef: 9, gain: 0.3 },
};

function firingRateHz(p: KindProfile, speed: number): number {
  const v = speed < 0 ? -speed : speed;
  const gear = v >= 32 ? 4 : Math.floor(v / 8);
  const gNorm = (v - gear * 8) / 8;
  const clampedG = gNorm < 0 ? 0 : gNorm > 1 ? 1 : gNorm;
  const vNorm = v / 8 > 1 ? 1 : v / 8;
  const through = v < 0.5 ? 0 : clampedG * 0.55 + 0.45 * vNorm;
  return ((p.idleRpm + p.spanRpm * through) / 60) * p.firingsPerRev;
}

class TrafficSlot {
  readonly spatial: SpatialProcessor;
  private readonly engLp: SmoothedBiquad;
  private readonly tyreBp: SmoothedBiquad;
  private readonly hornLp: SmoothedBiquad;
  private readonly airBrakeBp: SmoothedBiquad;
  private readonly fScratch = new Float64Array(4);

  readonly posArr = new Float64Array(3);
  readonly velArr = new Float64Array(3);
  readonly posVec: Vec3;
  readonly velVec: Vec3;

  // [0]:active, [1]:env, [2]:speed, [3]:load, [4]:rate, [5]:hornEnv, [6]:hornTgt,
  // [7]:airEnv, [8]:airTgt, [9]:ph, [10]:halfPh, [11]:hPh1, [12]:hPh2, [13]:pulse
  readonly st = new Float64Array(14);
  id = -1;
  kind: TrafficKind = 'four';
  prevHorn = false;
  prevAirBrake = false;
  rng: number;

  constructor(sampleRate: number, seed: number, blockSize: number) {
    this.rng = seed | 1;
    this.spatial = new SpatialProcessor(sampleRate, blockSize);
    this.engLp = new SmoothedBiquad('lowpass', sampleRate, 900, 0.85, 0, 0.02);
    this.tyreBp = new SmoothedBiquad('bandpass', sampleRate, 880, 0.75, 0, 0.025);
    this.hornLp = new SmoothedBiquad('lowpass', sampleRate, 2200, 0.9, 0, 0.015);
    this.airBrakeBp = new SmoothedBiquad('bandpass', sampleRate, 3400, 1.1, 0, 0.015);
    this.posVec = this.posArr as unknown as Vec3;
    this.velVec = this.velArr as unknown as Vec3;
  }

  reset(): void {
    this.st.fill(0);
    this.id = -1;
    this.prevHorn = false;
    this.prevAirBrake = false;
    this.spatial.reset();
    this.engLp.reset();
    this.tyreBp.reset();
    this.hornLp.reset();
    this.airBrakeBp.reset();
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < 14; i++) if (isSubnormalNumber(this.st[i]!)) return true;
    return (
      this.spatial.hasSubnormalState() ||
      this.engLp.hasSubnormalState() ||
      this.tyreBp.hasSubnormalState() ||
      this.hornLp.hasSubnormalState() ||
      this.airBrakeBp.hasSubnormalState()
    );
  }

  assign(v: TrafficAudioVoice, snap: boolean): void {
    this.id = v.id;
    this.kind = v.kind;
    this.posArr[0] = v.pos[0] - v.pos[0] === 0 ? v.pos[0] : 0;
    this.posArr[1] = v.pos[1] - v.pos[1] === 0 ? v.pos[1] : 1.4;
    this.posArr[2] = v.pos[2] - v.pos[2] === 0 ? v.pos[2] : 0;
    this.velArr[0] = v.vel[0] - v.vel[0] === 0 ? v.vel[0] : 0;
    this.velArr[1] = v.vel[1] - v.vel[1] === 0 ? v.vel[1] : 0;
    this.velArr[2] = v.vel[2] - v.vel[2] === 0 ? v.vel[2] : 0;
    const p = PROFILES[v.kind];
    this.st[0] = 1;
    this.st[2] = v.speed - v.speed === 0 ? (v.speed < 0 ? 0 : v.speed > 120 ? 120 : v.speed) : 0;
    const ld = 0.35 + (v.accel - v.accel === 0 ? v.accel : 0) * 0.25;
    this.st[3] = ld < 0.15 ? 0.15 : ld > 1 ? 1 : ld;
    this.st[4] = firingRateHz(p, this.st[2]!);
    this.st[6] = v.horn ? 1 : 0;
    this.st[8] = v.airBrake ? 1 : 0;
    if (snap) {
      this.st[1] = 1;
      this.st[5] = this.st[6]!;
      this.st[7] = this.st[8]!;
    }
  }

  release(): void {
    this.st[0] = 0;
    this.st[6] = 0;
    this.st[8] = 0;
  }

  renderSlot(
    listener: ListenerState,
    outL: Float32Array,
    outR: Float32Array,
    monoBuf: Float32Array,
    engBuf: Float32Array,
    tyreBuf: Float32Array,
    hornBuf: Float32Array,
    airBuf: Float32Array,
    count: number,
    invSr: number,
    snapSpatial: boolean,
  ): void {
    const s = this.st;
    const tgtEnv = s[0]!;
    if (tgtEnv < 0.5 && s[1]! < 1e-4 && s[5]! < 1e-4 && s[7]! < 1e-4) {
      this.id = -1;
      return;
    }

    const p = PROFILES[this.kind];
    this.spatial.updateFrom(listener, this.posVec, this.velVec, p.dRef, snapSpatial);
    const dopp = this.spatial.currentDoppler;

    const fs = this.fScratch;
    const engCut = p.cutoffHz * (0.75 + 0.45 * s[3]!) * dopp;
    fs[0] = engCut < 200 ? 200 : engCut > 5500 ? 5500 : engCut; fs[1] = 0.9;
    this.engLp.setTargetFrom(fs, 0, false);
    const hCut = p.hornHz * 4.5 * dopp;
    fs[0] = hCut < 600 ? 600 : hCut > 4800 ? 4800 : hCut; fs[1] = 0.85;
    this.hornLp.setTargetFrom(fs, 0, false);

    const envC = 1 - Math.exp(-3 / (0.04 / invSr));
    const hC = 1 - Math.exp(-3 / (0.014 / invSr));
    const rate = s[4]! * dopp;
    const speed = s[2]!;
    const load = s[3]!;
    const tyreNorm = speed / 32 > 1 ? 1 : speed / 32;
    const hornF1 = p.hornHz * dopp;
    const hornF2 = hornF1 * p.hornRatio;
    const rumble = p.rumble;
    const grit = p.grit;

    let env = s[1]!, hEnv = s[5]!, airEnv = s[7]!;
    const hTgt = s[6]!, airTgt = s[8]!;
    let ph = s[9]!, halfPh = s[10]!, hPh1 = s[11]!, hPh2 = s[12]!, pulse = s[13]!;
    let r = this.rng;
    const pulseDecay = 1 - (rate * 3.0 * invSr > 0.45 ? 0.45 : rate * 3.0 * invSr);
    const activeHorn = hEnv > 1e-4 || hTgt > 0.5;
    const activeAir = airEnv > 1e-4 || airTgt > 0.5;

    for (let i = 0; i < count; i++) {
      env += (tgtEnv - env) * envC;
      r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
      const n = r / 2147483648;

      ph += rate * invSr;
      if (ph >= 1) { ph -= 1; pulse = 0.85 + 0.3 * (n < 0 ? -n : n); }
      halfPh += rate * 0.5 * invSr;
      if (halfPh >= 1) halfPh -= 1;
      pulse *= pulseDecay;

      // Band-limited combustion harmonics with subtle asymmetric compression + half-order rumble + intake grit
      const rawBody =
        Math.sin(ph * TWO_PI) * 0.52 +
        Math.sin(ph * TWO_PI * 2) * (0.28 + load * 0.2) +
        Math.sin(ph * TWO_PI * 3) * (0.14 + load * 0.14) +
        Math.sin(halfPh * TWO_PI) * rumble * 0.56 +
        (pulse - 0.25) * 0.42 +
        n * grit * 0.18;
      engBuf[i] = Math.tanh(rawBody * 1.38) * p.gain * env;
      tyreBuf[i] = n * tyreNorm * p.tyreScale * env;

      if (activeHorn) {
        hEnv += (hTgt - hEnv) * hC;
        hPh1 += hornF1 * invSr; if (hPh1 >= 1) hPh1 -= 1;
        hPh2 += hornF2 * invSr; if (hPh2 >= 1) hPh2 -= 1;
        // Diaphragm/air horn with realistic reed edge + slight air noise
        const rawH =
          Math.sin(hPh1 * TWO_PI) * 0.62 +
          Math.sin(hPh2 * TWO_PI) * 0.46 +
          Math.sin(hPh1 * TWO_PI * 2) * 0.24 +
          Math.sin(hPh1 * TWO_PI * 3) * 0.18 +
          Math.sin(hPh2 * TWO_PI * 3) * 0.11 +
          n * 0.04;
        hornBuf[i] = Math.tanh(rawH * 1.65) * hEnv * 0.32;
      } else {
        hornBuf[i] = 0;
      }

      if (activeAir) {
        airEnv += (airTgt - airEnv) * hC;
        airBuf[i] = n * airEnv * 0.28;
      } else {
        airBuf[i] = 0;
      }
    }

    this.rng = r;
    s[1] = env > -1e-20 && env < 1e-20 ? 0 : env;
    s[5] = hEnv > -1e-20 && hEnv < 1e-20 ? 0 : hEnv;
    s[7] = airEnv > -1e-20 && airEnv < 1e-20 ? 0 : airEnv;
    s[9] = ph; s[10] = halfPh; s[11] = hPh1; s[12] = hPh2;
    s[13] = pulse > -1e-20 && pulse < 1e-20 ? 0 : pulse;

    this.engLp.processBlock(engBuf, count);
    this.tyreBp.processBlock(tyreBuf, count);
    if (activeHorn) this.hornLp.processBlock(hornBuf, count);
    if (activeAir) this.airBrakeBp.processBlock(airBuf, count);

    for (let i = 0; i < count; i++) {
      monoBuf[i] = engBuf[i]! + tyreBuf[i]! + hornBuf[i]! + airBuf[i]!;
    }
    this.spatial.processBlock(monoBuf, outL, outR, true, count);
  }
}

export class TrafficDsp implements SoundModule {
  private readonly samples?: SamplePlayer;
  private readonly slots: readonly TrafficSlot[];
  private readonly whooshBp: SmoothedBiquad;
  private readonly whooshSub: SmoothedBiquad;
  private readonly fScratch = new Float64Array(4);
  private readonly wSt = new Float64Array(5); // [0]:t, [1]:dur, [2]:str, [3]:pan, [4]:rng
  private rng = 0x41c64e6d | 1;
  private readonly invSr: number;

  private bufSize = 0;
  private monoBuf!: Float32Array;
  private engBuf!: Float32Array;
  private tyreBuf!: Float32Array;
  private hornBuf!: Float32Array;
  private airBuf!: Float32Array;
  private whooshBuf!: Float32Array;

  private readonly assigned = new Uint8Array(MAX_TRAFFIC_VOICES);
  private readonly snapSlot = new Uint8Array(MAX_TRAFFIC_VOICES);
  private readonly playOpts: { bus: 'world'; gain: number; rate: number; pan: number; loop: boolean; priority: number };
  private readonly playOptsHorn: {
    bus: 'world'; gain: number; rate: number; pan: number; loop: boolean; priority: number;
    spatial: { pos: Vec3; vel: Vec3; dRef: number };
  };

  constructor(sampleRate: number, samples?: SamplePlayer, initialBlockSize = 128) {
    this.samples = samples;
    this.invSr = 1 / sampleRate;
    const sList: TrafficSlot[] = [];
    for (let i = 0; i < MAX_TRAFFIC_VOICES; i++) {
      sList.push(new TrafficSlot(sampleRate, 0x13579bdf + i * 0x2468ace1, initialBlockSize));
    }
    this.slots = sList;
    this.whooshBp = new SmoothedBiquad('bandpass', sampleRate, 480, 1.0, 0, 0.015);
    this.whooshSub = new SmoothedBiquad('lowpass', sampleRate, 160, 0.8, 0, 0.015);
    this.playOpts = { bus: 'world', gain: 0.3, rate: 1, pan: 0, loop: false, priority: 75 };
    this.playOptsHorn = {
      bus: 'world', gain: 0.3, rate: 1, pan: 0, loop: false, priority: 72,
      spatial: { pos: sList[0]!.posVec, vel: sList[0]!.velVec, dRef: 9 },
    };
    this.ensureCapacity(initialBlockSize);
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufSize) return;
    this.bufSize = n;
    this.monoBuf = new Float32Array(n);
    this.engBuf = new Float32Array(n);
    this.tyreBuf = new Float32Array(n);
    this.hornBuf = new Float32Array(n);
    this.airBuf = new Float32Array(n);
    this.whooshBuf = new Float32Array(n);
  }

  setFrame(_frame: AudioFrame): void {}

  private triggerHornSample(slot: TrafficSlot): void {
    if (!this.samples) return;
    const isHeavy = slot.kind === 'truck' || slot.kind === 'bus';
    const id = isHeavy ? 'horn_truck' : slot.kind === 'bike' ? null : 'horn_car';
    if (!id || !this.samples.hasSample(id)) return;
    const p = PROFILES[slot.kind];
    this.playOptsHorn.gain = isHeavy ? 0.36 : 0.28;
    this.playOptsHorn.rate = slot.kind === 'supercar' ? 1.12 : slot.kind === 'eight' ? 0.90 : slot.kind === 'bus' ? 1.08 : 1.0;
    this.playOptsHorn.spatial.pos = slot.posVec;
    this.playOptsHorn.spatial.vel = slot.velVec;
    this.playOptsHorn.spatial.dRef = p.dRef;
    this.samples.play(id, this.playOptsHorn as PlaySampleOptions);
  }

  setTraffic(voices: readonly TrafficAudioVoice[]): void {
    const slots = this.slots;
    const used = this.assigned;
    used.fill(0);
    const n = voices.length < MAX_TRAFFIC_VOICES ? voices.length : MAX_TRAFFIC_VOICES;

    // 1. Match existing vehicle IDs first (prevents pitch/spatial jumps)
    for (let vi = 0; vi < n; vi++) {
      const v = voices[vi]!;
      for (let si = 0; si < MAX_TRAFFIC_VOICES; si++) {
        if (used[si] === 0 && slots[si]!.id === v.id) {
          const sl = slots[si]!;
          const hornEdge = v.horn && !sl.prevHorn;
          sl.prevHorn = v.horn;
          sl.prevAirBrake = v.airBrake;
          sl.assign(v, false);
          if (hornEdge) this.triggerHornSample(sl);
          used[si] = 1;
          break;
        }
      }
    }

    // 2. Assign new voices to free or releasing slots
    for (let vi = 0; vi < n; vi++) {
      const v = voices[vi]!;
      let matched = false;
      for (let si = 0; si < MAX_TRAFFIC_VOICES; si++) {
        if (slots[si]!.id === v.id && used[si] === 1) { matched = true; break; }
      }
      if (matched) continue;
      let freeSlot = -1;
      for (let si = 0; si < MAX_TRAFFIC_VOICES; si++) {
        if (used[si] === 0 && slots[si]!.id === -1) { freeSlot = si; break; }
      }
      if (freeSlot === -1) {
        for (let si = 0; si < MAX_TRAFFIC_VOICES; si++) {
          if (used[si] === 0) { freeSlot = si; break; }
        }
      }
      if (freeSlot >= 0) {
        const sl = slots[freeSlot]!;
        sl.assign(v, true);
        sl.prevHorn = v.horn;
        sl.prevAirBrake = v.airBrake;
        if (v.horn) this.triggerHornSample(sl);
        used[freeSlot] = 1;
        this.snapSlot[freeSlot] = 1;
      }
    }

    // 3. Smoothly release unmatched slots
    for (let si = 0; si < MAX_TRAFFIC_VOICES; si++) {
      if (used[si] === 0) {
        slots[si]!.prevHorn = false;
        slots[si]!.prevAirBrake = false;
        slots[si]!.release();
      }
    }
  }

  handleEvent(event: AudioEvent): void {
    if (event.type === 'whoosh') {
      const str = event.strength - event.strength === 0 ? (event.strength < 0 ? 0 : event.strength > 1 ? 1 : event.strength) : 0.5;
      const pan = event.pan - event.pan === 0 ? (event.pan < -1 ? -1 : event.pan > 1 ? 1 : event.pan) : 0;
      this.wSt[0] = 0.0001;
      this.wSt[1] = 0.36 + (1 - str) * 0.14;
      this.wSt[2] = str;
      this.wSt[3] = pan;
      if (this.samples?.hasSample('pass_whoosh_1')) {
        this.playOpts.gain = 0.25 * str;
        this.playOpts.rate = 0.88 + str * 0.28;
        this.playOpts.pan = pan;
        this.samples.play('pass_whoosh_1', this.playOpts as PlaySampleOptions);
      }
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_TRAFFIC_VOICES; i++) this.slots[i]!.reset();
    this.wSt.fill(0);
    this.whooshBp.reset();
    this.whooshSub.reset();
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < MAX_TRAFFIC_VOICES; i++) if (this.slots[i]!.hasSubnormalState()) return true;
    return this.whooshBp.hasSubnormalState() || this.whooshSub.hasSubnormalState();
  }

  render(buses: BusBuffers, _frame: AudioFrame, count: number, listener?: ListenerState): void {
    this.ensureCapacity(count);
    const outL = buses.world.left;
    const outR = buses.world.right;

    if (listener) {
      for (let i = 0; i < MAX_TRAFFIC_VOICES; i++) {
        const snap = this.snapSlot[i] === 1;
        this.snapSlot[i] = 0;
        this.slots[i]!.renderSlot(
          listener, outL, outR, this.monoBuf, this.engBuf, this.tyreBuf, this.hornBuf, this.airBuf,
          count, this.invSr, snap,
        );
      }
    }

    // Pass-by aerodynamic whoosh
    let wt = this.wSt[0]!;
    if (wt > 0) {
      const dur = this.wSt[1]!, str = this.wSt[2]!, pan = this.wSt[3]!;
      const invSr = this.invSr;
      const uMid = wt / dur;
      const sweepHz = 180 + Math.sin((uMid > 1 ? 1 : uMid) * Math.PI) * (540 + str * 680);
      this.fScratch[0] = sweepHz; this.fScratch[1] = 1.0;
      this.whooshBp.setTargetFrom(this.fScratch, 0, false);

      let r = this.rng;
      const wBuf = this.whooshBuf;
      const subBuf = this.engBuf;
      for (let i = 0; i < count; i++) {
        if (wt > 0) {
          wt += invSr;
          if (wt >= dur) { wt = 0; wBuf[i] = 0; subBuf[i] = 0; }
          else {
            const u = wt / dur;
            const env = Math.sin(u * Math.PI);
            const env2 = env * env * str;
            r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
            const n = r / 2147483648;
            wBuf[i] = n * env2 * 0.38;
            subBuf[i] = n * env2 * 0.28;
          }
        } else {
          wBuf[i] = 0; subBuf[i] = 0;
        }
      }
      this.rng = r;
      this.wSt[0] = wt;
      this.whooshBp.processBlock(wBuf, count);
      this.whooshSub.processBlock(subBuf, count);
      const ang = (pan + 1) * (Math.PI * 0.25);
      const gL = Math.cos(ang), gR = Math.sin(ang);
      for (let i = 0; i < count; i++) {
        const v = wBuf[i]! + subBuf[i]!;
        outL[i] = outL[i]! + v * gL;
        outR[i] = outR[i]! + v * gR;
      }
    }
  }
}
