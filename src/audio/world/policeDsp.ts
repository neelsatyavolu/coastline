/**
 * Police sirens (up to 5 spatialised units) and overhead helicopter
 * (18-24 Hz rotor modulation + 1.6-2.2 kHz turboshaft turbine + elevation spatialisation).
 * Zero steady-state allocations in render().
 */

import type { PoliceSound } from '../../police/sound';
import { clamp01, isSubnormalNumber, SmoothedBiquad } from '../dsp/primitives';
import { SpatialProcessor } from '../dsp/spatial';
import type { PlaySampleOptions, SamplePlayer } from '../samples/player';
import type {
  AudioFrame,
  BusBuffers,
  CarId,
  ListenerState,
  PoliceAudioState,
  SirenMode,
  SoundModule,
  Vec3,
} from '../types';

export const MAX_POLICE_VOICES = 5;
const TWO_PI = Math.PI * 2;
const SIREN_DREF = 22;
const HELI_DREF = 45;

/** Adapt src/police/sound.ts `PoliceSound` directly into `PoliceAudioState`. */
export function fromPoliceSound(ps: PoliceSound): PoliceAudioState {
  return {
    units: ps.sirens.map((u) => ({
      id: u.id,
      pos: [u.x, u.y, u.z],
      vel: [u.vx, 0, u.vz],
      siren: u.mode,
    })),
    helicopter: ps.helicopter
      ? {
          active: true,
          pos: [ps.helicopter.x, ps.helicopter.y, ps.helicopter.z],
          vel: [ps.helicopter.vx, 0, ps.helicopter.vz],
        }
      : null,
  };
}

class SirenSlot {
  readonly spatial: SpatialProcessor;
  private readonly hornBp: SmoothedBiquad;
  readonly posArr = new Float64Array(3);
  readonly velArr = new Float64Array(3);
  readonly posVec: Vec3;
  readonly velVec: Vec3;

  // [0]:targetEnv, [1]:env, [2]:lfoPhase, [3]:carrierPhase, [4]:rateOffset
  readonly st = new Float64Array(5);
  id = -1;
  mode: SirenMode = 'off';
  synthMode: SirenMode = 'off';
  sampleHandle = -1;
  sampleMode: SirenMode = 'off';

  constructor(sampleRate: number, phaseOffset: number, blockSize: number) {
    this.spatial = new SpatialProcessor(sampleRate, blockSize);
    this.hornBp = new SmoothedBiquad('bandpass', sampleRate, 1180, 0.9, 0, 0.02);
    this.posVec = this.posArr as unknown as Vec3;
    this.velVec = this.velArr as unknown as Vec3;
    this.st[2] = phaseOffset;
    this.st[4] = 1 + (phaseOffset - 0.5) * 0.06;
  }

  reset(samples?: SamplePlayer): void {
    if (samples && this.sampleHandle >= 64) samples.stopVoice(this.sampleHandle, true);
    this.sampleHandle = -1;
    this.sampleMode = 'off';
    const off = this.st[4]!;
    this.st.fill(0);
    this.st[4] = off;
    this.id = -1;
    this.mode = 'off';
    this.synthMode = 'off';
    this.spatial.reset();
    this.hornBp.reset();
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < 5; i++) if (isSubnormalNumber(this.st[i]!)) return true;
    return this.spatial.hasSubnormalState() || this.hornBp.hasSubnormalState();
  }
}

export class PoliceDsp implements SoundModule {
  private readonly samples?: SamplePlayer;
  private readonly slots: readonly SirenSlot[];
  private readonly assigned = new Uint8Array(MAX_POLICE_VOICES);
  private readonly snapSlot = new Uint8Array(MAX_POLICE_VOICES);

  // Helicopter state & filters
  private readonly heliSpatial: SpatialProcessor;
  private readonly heliRotorLp: SmoothedBiquad;
  private readonly heliSlapBp: SmoothedBiquad;
  private readonly heliJetBp: SmoothedBiquad;
  private readonly heliPosArr = new Float64Array(3);
  private readonly heliVelArr = new Float64Array(3);
  private readonly heliPosVec: Vec3;
  private readonly heliVelVec: Vec3;
  // [0]:targetEnv, [1]:env, [2]:bladePh, [3]:tailPh, [4]:turbPh, [5]:bodyPh
  private readonly hSt = new Float64Array(6);
  private heliSnap = false;
  private heliRng = 0x7f4a7c15 | 1;
  private heliSampleHandle = -1;

  private lastDecodedBytes = -1;
  private wailId = 'siren_wail';
  private yelpId = 'siren_yelp';
  private phaserId = 'siren_phaser';
  private sirenLevel = 1;
  private hasWailSample = false;
  private hasYelpSample = false;
  private hasPhaserSample = false;
  private hasHeliSample = false;
  // [0]:wailGain, [1]:yelpGain, [2]:phaserGain, [3]:heliGain (Float64Array avoids HeapNumber boxing)
  private readonly smpGains = new Float64Array([1, 1, 1, 1]);
  private readonly voiceScratch = new Float64Array(2);

  private readonly playOptsManual: {
    bus: 'world'; gain: number; rate: number; pan: number; loop: boolean; priority: number; manualRender: boolean;
  };

  private bufSize = 0;
  private monoBuf!: Float32Array;
  private tmp1!: Float32Array;
  private tmp2!: Float32Array;
  private tmp3!: Float32Array;
  private readonly invSr: number;
  private readonly envCoeff: number;

  constructor(sampleRate: number, samples?: SamplePlayer, initialBlockSize = 128) {
    this.samples = samples;
    this.invSr = 1 / sampleRate;
    this.envCoeff = 1 - Math.exp(-3 / (0.045 * sampleRate));

    const list: SirenSlot[] = [];
    for (let i = 0; i < MAX_POLICE_VOICES; i++) {
      list.push(new SirenSlot(sampleRate, (i * 0.23) % 1, initialBlockSize));
    }
    this.slots = list;

    this.heliSpatial = new SpatialProcessor(sampleRate, initialBlockSize);
    this.heliRotorLp = new SmoothedBiquad('lowpass', sampleRate, 145, 0.85, 0, 0.02);
    this.heliSlapBp = new SmoothedBiquad('bandpass', sampleRate, 460, 1.3, 0, 0.02);
    this.heliJetBp = new SmoothedBiquad('bandpass', sampleRate, 1940, 2.4, 0, 0.02);
    this.heliPosVec = this.heliPosArr as unknown as Vec3;
    this.heliVelVec = this.heliVelArr as unknown as Vec3;

    this.playOptsManual = {
      bus: 'world', gain: 1.0, rate: 1, pan: 0, loop: true, priority: 95, manualRender: true,
    };
    this.ensureCapacity(initialBlockSize);
  }

  private measureSampleGain(id: string, targetRms: number): number {
    const smp = this.samples?.getSample(id);
    if (!smp || smp.left.length === 0) return 1.0;
    const buf = smp.left;
    const start = Math.max(0, Math.min(buf.length - 1, smp.loopStart));
    const end = smp.loopEnd > start && smp.loopEnd <= buf.length ? smp.loopEnd : buf.length;
    const step = Math.max(1, Math.floor((end - start) / 4096));
    let sum = 0, cnt = 0;
    for (let i = start; i < end; i += step) {
      const v = buf[i]! / 32768;
      sum += v * v;
      cnt++;
    }
    const r = cnt > 0 ? Math.max(0.015, Math.sqrt(sum / cnt)) : 0.12;
    const g = targetRms / r;
    return g < 0.25 ? 0.25 : g > 3.2 ? 3.2 : g;
  }

  private ensureCapacity(n: number): void {
    if (n <= this.bufSize) return;
    this.bufSize = n;
    this.monoBuf = new Float32Array(n);
    this.tmp1 = new Float32Array(n);
    this.tmp2 = new Float32Array(n);
    this.tmp3 = new Float32Array(n);
  }

  setCar(id: CarId): void {
    const own = id === 'patrol' || id === 'hellcat';
    this.wailId = own ? 'patrol_wail' : 'siren_wail';
    this.yelpId = own ? 'patrol_yelp' : 'siren_yelp';
    this.phaserId = own ? 'patrol_phaser' : 'siren_phaser';
    // The player's siren stays within a few metres for the entire chase, but must still cut through.
    this.sirenLevel = own ? 0.6 : 1;
    this.lastDecodedBytes = -1;
  }

  private syncSamples(): void {
    if (!this.samples) return;
    const b = this.samples.getDecodedBytes();
    if (b === this.lastDecodedBytes) return;
    this.lastDecodedBytes = b;
    this.hasWailSample = this.samples.hasSample(this.wailId);
    this.hasYelpSample = this.samples.hasSample(this.yelpId);
    this.hasPhaserSample = this.samples.hasSample(this.phaserId);
    this.hasHeliSample = this.samples.hasSample('heli_rotor');
    // Match pre-spatial mono RMS to synth siren (~0.21) and synth helicopter (~0.09)
    if (this.hasWailSample) this.smpGains[0] = this.measureSampleGain(this.wailId, 0.21);
    if (this.hasYelpSample) this.smpGains[1] = this.measureSampleGain(this.yelpId, 0.21);
    if (this.hasPhaserSample) this.smpGains[2] = this.measureSampleGain(this.phaserId, 0.21);
    if (this.hasHeliSample) this.smpGains[3] = this.measureSampleGain('heli_rotor', 0.092);
  }

  setFrame(_frame: AudioFrame): void {}

  setPolice(state: PoliceAudioState): void {
    const volume = clamp01(state.volume ?? 1);
    const slots = this.slots;
    const used = this.assigned;
    used.fill(0);
    const units = state.units;
    const n = units.length < MAX_POLICE_VOICES ? units.length : MAX_POLICE_VOICES;

    // 1. Match active unit IDs
    for (let ui = 0; ui < n; ui++) {
      const u = units[ui]!;
      for (let si = 0; si < MAX_POLICE_VOICES; si++) {
        if (used[si] === 0 && slots[si]!.id === u.id) {
          const sl = slots[si]!;
          sl.mode = u.siren;
          sl.st[0] = u.siren === 'off' ? 0 : volume;
          sl.posArr[0] = u.pos[0] - u.pos[0] === 0 ? u.pos[0] : 0;
          sl.posArr[1] = u.pos[1] - u.pos[1] === 0 ? u.pos[1] : 1.4;
          sl.posArr[2] = u.pos[2] - u.pos[2] === 0 ? u.pos[2] : 0;
          sl.velArr[0] = u.vel[0] - u.vel[0] === 0 ? u.vel[0] : 0;
          sl.velArr[1] = u.vel[1] - u.vel[1] === 0 ? u.vel[1] : 0;
          sl.velArr[2] = u.vel[2] - u.vel[2] === 0 ? u.vel[2] : 0;
          used[si] = 1;
          break;
        }
      }
    }

    // 2. Allocate new units
    for (let ui = 0; ui < n; ui++) {
      const u = units[ui]!;
      let matched = false;
      for (let si = 0; si < MAX_POLICE_VOICES; si++) {
        if (slots[si]!.id === u.id && used[si] === 1) { matched = true; break; }
      }
      if (matched) continue;
      let freeSlot = -1;
      for (let si = 0; si < MAX_POLICE_VOICES; si++) {
        if (used[si] === 0 && slots[si]!.id === -1) { freeSlot = si; break; }
      }
      if (freeSlot === -1) {
        for (let si = 0; si < MAX_POLICE_VOICES; si++) if (used[si] === 0) { freeSlot = si; break; }
      }
      if (freeSlot >= 0) {
        const sl = slots[freeSlot]!;
        sl.id = u.id;
        sl.mode = u.siren;
        sl.st[0] = u.siren === 'off' ? 0 : volume;
        sl.posArr[0] = u.pos[0] - u.pos[0] === 0 ? u.pos[0] : 0;
        sl.posArr[1] = u.pos[1] - u.pos[1] === 0 ? u.pos[1] : 1.4;
        sl.posArr[2] = u.pos[2] - u.pos[2] === 0 ? u.pos[2] : 0;
        sl.velArr[0] = u.vel[0] - u.vel[0] === 0 ? u.vel[0] : 0;
        sl.velArr[1] = u.vel[1] - u.vel[1] === 0 ? u.vel[1] : 0;
        sl.velArr[2] = u.vel[2] - u.vel[2] === 0 ? u.vel[2] : 0;
        used[freeSlot] = 1;
        this.snapSlot[freeSlot] = 1;
      }
    }

    // 3. Release unmatched slots
    for (let si = 0; si < MAX_POLICE_VOICES; si++) {
      if (used[si] === 0) {
        slots[si]!.st[0] = 0;
        slots[si]!.mode = 'off';
      }
    }

    // 4. Helicopter state
    const h = state.helicopter;
    if (h && h.active) {
      if (this.hSt[0]! < 0.5 && this.hSt[1]! < 1e-3) this.heliSnap = true;
      this.hSt[0] = 1;
      this.heliPosArr[0] = h.pos[0] - h.pos[0] === 0 ? h.pos[0] : 0;
      this.heliPosArr[1] = h.pos[1] - h.pos[1] === 0 ? h.pos[1] : 34;
      this.heliPosArr[2] = h.pos[2] - h.pos[2] === 0 ? h.pos[2] : 0;
      this.heliVelArr[0] = h.vel[0] - h.vel[0] === 0 ? h.vel[0] : 0;
      this.heliVelArr[1] = h.vel[1] - h.vel[1] === 0 ? h.vel[1] : 0;
      this.heliVelArr[2] = h.vel[2] - h.vel[2] === 0 ? h.vel[2] : 0;
    } else {
      this.hSt[0] = 0;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_POLICE_VOICES; i++) this.slots[i]!.reset(this.samples);
    if (this.samples && this.heliSampleHandle >= 64) this.samples.stopVoice(this.heliSampleHandle, true);
    this.heliSampleHandle = -1;
    this.hSt.fill(0);
    this.heliSpatial.reset();
    this.heliRotorLp.reset();
    this.heliSlapBp.reset();
    this.heliJetBp.reset();
  }

  hasSubnormalState(): boolean {
    for (let i = 0; i < MAX_POLICE_VOICES; i++) if (this.slots[i]!.hasSubnormalState()) return true;
    for (let i = 0; i < 6; i++) if (isSubnormalNumber(this.hSt[i]!)) return true;
    return (
      this.heliSpatial.hasSubnormalState() ||
      this.heliRotorLp.hasSubnormalState() ||
      this.heliSlapBp.hasSubnormalState() ||
      this.heliJetBp.hasSubnormalState()
    );
  }

  private sampleIdForMode(mode: SirenMode): string | null {
    if (mode === 'wail' && this.hasWailSample) return this.wailId;
    if (mode === 'yelp' && this.hasYelpSample) return this.yelpId;
    if (mode === 'phaser' && this.hasPhaserSample) return this.phaserId;
    return null;
  }

  private updateSirenSample(slot: SirenSlot): boolean {
    if (!this.samples) return false;
    const volume = slot.st[0]!;
    const smpId = volume > 0 ? this.sampleIdForMode(slot.mode) : null;
    // Keep rendering the previous voice until its release finishes, even on a tone change.
    if (slot.sampleHandle >= 64 && (!smpId || slot.sampleMode !== slot.mode)) {
      if (this.samples.isPlaying(slot.sampleHandle)) this.samples.stopVoice(slot.sampleHandle, false);
      if (this.samples.isActiveOrReleasing(slot.sampleHandle)) return true;
      slot.sampleHandle = -1;
      slot.sampleMode = 'off';
    }
    if (!smpId) return false;
    const gainIdx = slot.mode === 'yelp' ? 1 : slot.mode === 'phaser' ? 2 : 0;
    const g = this.smpGains[gainIdx]! * this.sirenLevel * volume;
    const rate = slot.st[4]! * slot.spatial.currentDoppler;
    if (slot.sampleHandle >= 64 && slot.sampleMode === slot.mode && this.samples.isPlaying(slot.sampleHandle)) {
      this.voiceScratch[0] = g;
      this.voiceScratch[1] = rate;
      this.samples.setVoiceParamsFrom(slot.sampleHandle, this.voiceScratch, 0);
      return true;
    }
    // A manually rendered voice cannot finish releasing after the handle is replaced.
    if (slot.sampleHandle >= 64) this.samples.stopVoice(slot.sampleHandle, true);
    this.playOptsManual.gain = g;
    this.playOptsManual.rate = rate;
    slot.sampleHandle = this.samples.play(smpId, this.playOptsManual as PlaySampleOptions);
    slot.sampleMode = slot.mode;
    return slot.sampleHandle >= 64;
  }

  render(buses: BusBuffers, _frame: AudioFrame, count: number, listener?: ListenerState): void {
    this.ensureCapacity(count);
    this.syncSamples();
    if (!listener) return;

    const outL = buses.world.left;
    const outR = buses.world.right;
    const mono = this.monoBuf;
    const invSr = this.invSr;
    const envC = this.envCoeff;

    // 1. Render up to 5 spatialised police sirens (both recorded samples and synth go mono through slot.spatial)
    for (let si = 0; si < MAX_POLICE_VOICES; si++) {
      const slot = this.slots[si]!;
      const st = slot.st;
      const tgt = st[0]!;
      const hasSmpActive = slot.sampleHandle >= 64 && this.samples !== undefined && this.samples.isActiveOrReleasing(slot.sampleHandle);
      const wantSmp = tgt > 0 && this.sampleIdForMode(slot.mode) !== null;

      if (!hasSmpActive && tgt === 0 && st[1]! < 1e-4) {
        slot.id = -1;
        slot.synthMode = 'off';
        st[1] = 0;
        continue;
      }

      const snap = this.snapSlot[si] === 1;
      this.snapSlot[si] = 0;
      slot.spatial.updateFrom(listener, slot.posVec, slot.velVec, SIREN_DREF, snap);
      const dopp = slot.spatial.currentDoppler;

      // Fade a synthetic tone down before a recording takes over, including on first load.
      const switching = st[1]! >= 1e-4 && (wantSmp || slot.synthMode !== slot.mode);
      const usingSample = !switching && this.updateSirenSample(slot);
      if (usingSample && this.samples) {
        st[1] = 0;
        if (this.samples.renderVoiceMono(slot.sampleHandle, mono, count)) {
          slot.spatial.processBlock(mono, outL, outR, true, count);
        }
        if (tgt === 0 && !this.samples.isActiveOrReleasing(slot.sampleHandle)) {
          slot.sampleHandle = -1;
          slot.sampleMode = 'off';
          slot.id = -1;
        }
        continue;
      }

      if (!switching && slot.synthMode !== slot.mode) {
        slot.synthMode = slot.mode;
        if (slot.mode === 'hiLo' || slot.mode === 'horn' || slot.mode === 'rumbler') st[2] = 0;
      }
      const mode = slot.synthMode;
      const horn = mode === 'horn';
      const rumbler = mode === 'rumbler';
      // Whelen 14201, p. 3: the 550/650 HiLo holds each note for one second.
      // For the electronic air horn the second oscillator is a detuned minor third.
      // The Rumbler sweeps a quarter of the yelp's pitch at its rate, felt as much as heard.
      const lfoHz = horn ? 443 * dopp : mode === 'hiLo' ? 0.5
        : (mode === 'yelp' || rumbler ? 3.1 : mode === 'phaser' ? 9.5 : 0.22) * st[4]!;
      const fLo = rumbler ? 165 : mode === 'phaser' ? 720 : 670;
      const fHi = rumbler ? 370 : mode === 'phaser' ? 1420 : 1475;
      // The air horn is meant to be heard over the siren; the Rumbler's low notes need more drive.
      const level = (horn ? 1.8 : rumbler ? 1.6 : 1) * 0.3 * this.sirenLevel;
      const fSpan = fHi - fLo;

      let env = st[1]!;
      let lfoPh = st[2]!;
      let carPh = st[3]!;
      for (let i = 0; i < count; i++) {
        env += switching ? -env * envC * 10 : (tgt - env) * envC;
        lfoPh += lfoHz * invSr;
        if (lfoPh >= 1) lfoPh -= 1;
        const freq = horn ? 370 : mode === 'hiLo' ? (lfoPh < 0.5 ? 550 : 650)
          : fLo + fSpan * (0.5 - 0.5 * Math.cos(lfoPh * TWO_PI));
        carPh += freq * dopp * invSr;
        if (carPh >= 1) carPh -= 1;
        // Horn-driver saturated carrier (strong fundamental + 3rd harmonic brassiness)
        const s1 = Math.sin(carPh * TWO_PI);
        const raw = horn
          ? s1 * 0.82 + Math.sin(lfoPh * TWO_PI) * 0.62 + Math.sin(carPh * TWO_PI * 2) * 0.32
            + Math.sin(lfoPh * TWO_PI * 3) * 0.23
          : rumbler ? s1 * 0.9 + Math.sin(carPh * TWO_PI * 2) * 0.3 + Math.sin(carPh * TWO_PI * 3) * 0.1
          : s1 * 0.78 + Math.sin(carPh * TWO_PI * 3) * 0.16 + Math.sin(carPh * TWO_PI * 2) * 0.08;
        mono[i] = Math.tanh(raw * 1.55) * env * level;
      }
      st[1] = env > -1e-20 && env < 1e-20 ? 0 : env;
      st[2] = lfoPh;
      st[3] = carPh;

      slot.spatial.processBlock(mono, outL, outR, true, count);
    }

    // 2. Render overhead helicopter (recorded rotor mono + turbine through heliSpatial for full 3D elevation/rear cues)
    const hSt = this.hSt;
    const hTgt = hSt[0]!;
    const heliSampleAlive = this.heliSampleHandle >= 64 && this.samples !== undefined && this.samples.isActiveOrReleasing(this.heliSampleHandle);

    if (hTgt > 0.5 || hSt[1]! > 1e-4 || heliSampleAlive) {
      this.heliSpatial.updateFrom(listener, this.heliPosVec, this.heliVelVec, HELI_DREF, this.heliSnap);
      this.heliSnap = false;
      const dopp = this.heliSpatial.currentDoppler;

      let heliHasSampleOut = false;
      if (this.hasHeliSample && this.samples) {
        if (hTgt > 0.5) {
          if (this.heliSampleHandle >= 64 && this.samples.isPlaying(this.heliSampleHandle)) {
            this.voiceScratch[0] = this.smpGains[3]!;
            this.voiceScratch[1] = dopp;
            this.samples.setVoiceParamsFrom(this.heliSampleHandle, this.voiceScratch, 0);
          } else {
            this.playOptsManual.gain = this.smpGains[3]!;
            this.playOptsManual.rate = dopp;
            this.heliSampleHandle = this.samples.play('heli_rotor', this.playOptsManual as PlaySampleOptions);
          }
        } else if (this.heliSampleHandle >= 64 && this.samples.isPlaying(this.heliSampleHandle)) {
          this.samples.stopVoice(this.heliSampleHandle, false);
        }
        if (this.heliSampleHandle >= 64) {
          heliHasSampleOut = this.samples.renderVoiceMono(this.heliSampleHandle, mono, count);
          if (!heliHasSampleOut) this.heliSampleHandle = -1;
        }
      }
      if (!heliHasSampleOut) mono.fill(0, 0, count);

      if (hTgt > 0.5 || hSt[1]! > 1e-4) {
        const bladeHz = 19.8 * dopp; // 4 blades * ~4.95 rev/s -> dead-center of 18..24 Hz
        const tailHz = 86 * dopp;
        const turbHz = 1880 * dopp; // dead-center of 1.6..2.2 kHz
        const rotorScale = heliHasSampleOut ? 0.30 : 1.0;

        let env = hSt[1]!, bPh = hSt[2]!, tPh = hSt[3]!, tbPh = hSt[4]!, bdPh = hSt[5]!;
        let r = this.heliRng;
        const t1 = this.tmp1, t2 = this.tmp2, t3 = this.tmp3;
        for (let i = 0; i < count; i++) {
          env += (hTgt - env) * envC;
          r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
          const n = r / 2147483648;
          bPh += bladeHz * invSr; if (bPh >= 1) bPh -= 1;
          tPh += tailHz * invSr; if (tPh >= 1) tPh -= 1;
          tbPh += turbHz * invSr; if (tbPh >= 1) tbPh -= 1;
          bdPh += 78 * dopp * invSr; if (bdPh >= 1) bdPh -= 1;

          // Characteristic sharp rotor "wop-wop" pulse envelope at 19.8 Hz
          const bladeWave = 0.5 - 0.5 * Math.cos(bPh * TWO_PI);
          const wop = bladeWave * bladeWave * bladeWave;
          const tailMod = 0.5 + 0.5 * Math.sin(tPh * TWO_PI);

          t1[i] = (Math.sin(bdPh * TWO_PI) * 0.55 + n * 0.65) * (0.14 + 0.86 * wop) * env * 0.44 * rotorScale;
          t2[i] = n * (0.18 + 0.82 * wop) * (0.75 + 0.25 * tailMod) * env * 0.22 * rotorScale;
          t3[i] = n * env * 0.095;
          mono[i] = mono[i]! + (Math.sin(tbPh * TWO_PI) * 0.04 + Math.sin(tbPh * TWO_PI * 2) * 0.01) * env;
        }
        this.heliRng = r;
        hSt[1] = env > -1e-20 && env < 1e-20 ? 0 : env;
        hSt[2] = bPh; hSt[3] = tPh; hSt[4] = tbPh; hSt[5] = bdPh;

        this.heliRotorLp.processBlock(t1, count);
        this.heliSlapBp.processBlock(t2, count);
        this.heliJetBp.processBlock(t3, count);
        for (let i = 0; i < count; i++) mono[i] = mono[i]! + t1[i]! + t2[i]! + t3[i]!;
      }
      this.heliSpatial.processBlock(mono, outL, outR, true, count);
    }
  }
}
