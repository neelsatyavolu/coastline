/**
 * Other vehicles: a few engine-and-tyre voices placed around the listener, plus
 * pass-by rushes, horns and the crunch of a collision.
 */
import { Biquad, Noise } from './dsp';
import type { EngineKind } from '../traffic/specs';

export const TRAFFIC_VOICES = 6;

export interface TrafficVoice {
  readonly engine: EngineKind;
  /** Firing frequency in hertz, already Doppler shifted. */
  readonly rate: number;
  /** How hard the engine is working, 0..1. */
  readonly load: number;
  /** Loudness after distance, 0..1. */
  readonly level: number;
  readonly pan: number;
  /** Tyre rush from its road speed, 0..1. */
  readonly tyres: number;
  /** 1 close by, towards 0 when distance has taken the treble. */
  readonly bright: number;
  /** Horn frequency (Doppler shifted) while it sounds, else 0. */
  readonly horn: number;
}

/** One slot per voice; null is silent. */
export type TrafficVoices = ReadonlyArray<TrafficVoice | null>;

interface Character {
  /** Share of the half-order throb, intake grit, and pulse sharpness. */
  readonly rumble: number;
  readonly grit: number;
  readonly buzz: number;
  readonly cutoff: number;
}

const CHARACTER: Record<EngineKind, Character> = {
  four: { rumble: 0.12, grit: 0.25, buzz: 0.25, cutoff: 900 },
  eight: { rumble: 0.75, grit: 0.3, buzz: 0.2, cutoff: 700 },
  diesel: { rumble: 0.4, grit: 0.85, buzz: 0.15, cutoff: 1100 },
  bike: { rumble: 0.05, grit: 0.3, buzz: 0.75, cutoff: 2600 },
  sports: { rumble: 0.3, grit: 0.35, buzz: 0.55, cutoff: 1800 },
};

const TURN = Math.PI * 2;
const panGains = (pan: number): [number, number] => {
  const a = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
};

class Voice {
  private readonly noise: Noise;
  private readonly tone: Biquad;
  private readonly rush: Biquad;
  private readonly air: Biquad;
  private readonly hornTone: Biquad;
  private target: TrafficVoice | null = null;
  private character = CHARACTER.four;
  private level = 0;
  private left = 0.7;
  private right = 0.7;
  private rate = 60;
  private tyres = 0;
  private load = 0;
  private horn = 0;
  private hornPitch = 400;
  private phase = 0;
  private half = 0;
  private pulse = 0;
  private hornA = 0;
  private hornB = 0;

  constructor(private readonly sampleRate: number, seed: number) {
    this.noise = new Noise(seed);
    this.tone = new Biquad('lowpass', sampleRate, 900, 0.9);
    this.rush = new Biquad('bandpass', sampleRate, 950, 0.7);
    this.air = new Biquad('lowpass', sampleRate, 6000, 0.7);
    this.hornTone = new Biquad('lowpass', sampleRate, 2400, 0.8);
  }

  set(voice: TrafficVoice | null): void {
    this.target = voice;
    if (voice) this.character = CHARACTER[voice.engine];
  }

  render(left: Float32Array, right: Float32Array, gain: number): void {
    const t = this.target;
    if (!t && this.level < 1e-4 && this.horn < 1e-3) return;
    const { sampleRate, character } = this;
    const ease = 1 - Math.exp(-left.length / sampleRate / 0.04);
    const [wantLeft, wantRight] = panGains(t?.pan ?? 0);
    const from = { level: this.level, left: this.left, right: this.right };
    this.level += ((t?.level ?? 0) - this.level) * ease;
    if (t) {
      // A voice handed to another vehicle starts at its pitch rather than sliding to it.
      this.rate = from.level < 0.002 ? t.rate : this.rate + (t.rate - this.rate) * ease;
      this.left += (wantLeft - this.left) * ease;
      this.right += (wantRight - this.right) * ease;
      this.tyres += (t.tyres - this.tyres) * ease;
      this.load += (t.load - this.load) * ease;
      if (t.horn > 0) this.hornPitch = t.horn;
      this.tone.set(character.cutoff * (0.35 + 0.65 * t.bright) + this.rate * 2.5, 0.9);
      this.air.set(900 + 9000 * t.bright * t.bright, 0.7);
    }
    const sounding = t && t.horn > 0 ? 1 : 0;
    const hornEase = 1 - Math.exp(-1 / (sampleRate * 0.012));
    const step = 1 / left.length;
    const decay = 1 - Math.min(0.5, (this.rate * 3.2) / sampleRate);
    for (let i = 0; i < left.length; i++) {
      const mix = i * step;
      const level = from.level + (this.level - from.level) * mix;
      const hiss = this.noise.next();
      this.phase += this.rate / sampleRate;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.pulse = 0.85 + 0.3 * Math.abs(hiss);
      }
      this.half += this.rate / 2 / sampleRate;
      if (this.half >= 1) this.half -= 1;
      this.pulse *= decay;
      const bang = (this.pulse - 0.28) * (1 + hiss * character.grit);
      const hum = Math.sin(this.phase * TURN) * 0.5 + Math.sin(this.phase * TURN * 2) * 0.3 * character.buzz
        + Math.sin(this.phase * TURN * 3) * 0.22 * character.buzz + Math.sin(this.half * TURN) * 0.7 * character.rumble;
      const engine = this.tone.run(bang * 0.9 + hum * 0.55) * (0.45 + 0.55 * this.load);
      const road = this.rush.run(hiss) * this.tyres * 1.5;
      let out = this.air.run(engine + road) * level;

      this.horn += (sounding - this.horn) * hornEase;
      if (this.horn > 1e-3) {
        this.hornA = (this.hornA + this.hornPitch / sampleRate) % 1;
        this.hornB = (this.hornB + (this.hornPitch * 1.26) / sampleRate) % 1;
        const reeds = Math.tanh((Math.sin(this.hornA * TURN) + Math.sin(this.hornB * TURN)
          + 0.5 * Math.sin(this.hornA * TURN * 2) + 0.4 * Math.sin(this.hornB * TURN * 3)) * 1.6);
        out += this.hornTone.run(reeds) * this.horn * Math.min(0.5, level * 1.4 + 0.04);
      }
      left[i] = left[i]! + out * (from.left + (this.left - from.left) * mix) * gain;
      right[i] = right[i]! + out * (from.right + (this.right - from.right) * mix) * gain;
    }
  }
}

/** The rush of air as something goes past. */
class Whoosh {
  private readonly noise = new Noise(0x51ed270b);
  private readonly band: Biquad;
  private age = 99;
  private strength = 0;
  private pan = 0;

  constructor(private readonly sampleRate: number) {
    this.band = new Biquad('bandpass', sampleRate, 800, 0.9);
  }

  trigger(strength: number, pan: number): void {
    this.age = 0;
    this.strength = Math.max(0, Math.min(1, strength));
    this.pan = pan;
  }

  render(left: Float32Array, right: Float32Array, gain: number): void {
    if (this.age > 0.9) return;
    const block = left.length / this.sampleRate;
    // Swells as the nose arrives, then falls away and drops in pitch.
    const frequency = 1500 * Math.exp(-this.age * 2.6) + 220;
    this.band.set(frequency, 0.8);
    // It crosses behind the listener's shoulder as it goes.
    const [l, r] = panGains(this.pan * (1 - Math.min(1, this.age * 1.2) * 0.6));
    for (let i = 0; i < left.length; i++) {
      const age = this.age + (block * i) / left.length;
      const envelope = age < 0.1 ? (age / 0.1) ** 2 : Math.exp(-(age - 0.1) * 6.5);
      const out = this.band.run(this.noise.next()) * envelope * this.strength * 1.9 * gain;
      left[i] = left[i]! + out * l;
      right[i] = right[i]! + out * r;
    }
    this.age += block;
  }
}

/** Folding panels and breaking glass. */
class Crunch {
  private readonly noise = new Noise(0x7a11c0de);
  private readonly panel: Biquad;
  private readonly glass: Biquad;
  private body = 0;
  private shards = 0;
  private grain = 0;
  private chime = 0;
  private chimePhase = 0;
  private chimePitch = 5000;

  constructor(private readonly sampleRate: number) {
    this.panel = new Biquad('bandpass', sampleRate, 420, 1.1);
    this.glass = new Biquad('highpass', sampleRate, 3600, 0.8);
  }

  trigger(speed: number): void {
    const force = Math.min(1, speed / 18);
    this.body = Math.max(this.body, 0.35 + 0.65 * force);
    this.shards = Math.max(this.shards, speed > 5 ? force : 0);
  }

  render(left: Float32Array, right: Float32Array, gain: number): void {
    if (this.body < 0.002 && this.shards < 0.002 && this.chime < 0.002) return;
    const rate = this.sampleRate;
    for (let i = 0; i < left.length; i++) {
      const hiss = this.noise.next();
      if (this.noise.unit() < (this.body * 260) / rate) this.grain = this.noise.unit();
      this.grain *= 1 - 300 / rate;
      this.body *= 1 - 7.5 / rate;
      this.shards *= 1 - 3.2 / rate;
      if (this.noise.unit() < (this.shards * 70) / rate) {
        this.chime = this.shards * (0.3 + 0.7 * this.noise.unit());
        this.chimePitch = 3200 + this.noise.unit() * 4800;
      }
      this.chime *= 1 - 90 / rate;
      this.chimePhase = (this.chimePhase + this.chimePitch / rate) % 1;
      const fold = this.panel.run(hiss * (this.body * this.body + this.grain * this.body * 2.5)) * 2.2;
      const break_ = this.glass.run(hiss * this.shards * this.grain) * 0.8 + Math.sin(this.chimePhase * TURN) * this.chime * 0.16;
      left[i] = left[i]! + (fold + break_) * gain;
      right[i] = right[i]! + (fold * 0.9 + break_) * gain;
    }
  }
}

export class TrafficAudio {
  private readonly voices: readonly Voice[];
  private readonly whooshes: readonly [Whoosh, Whoosh];
  private readonly crunch: Crunch;
  private next = 0;

  constructor(sampleRate: number) {
    this.voices = Array.from({ length: TRAFFIC_VOICES }, (_, i) => new Voice(sampleRate, 0x1234567 + i * 99991));
    this.whooshes = [new Whoosh(sampleRate), new Whoosh(sampleRate)];
    this.crunch = new Crunch(sampleRate);
  }

  set(voices: TrafficVoices): void {
    this.voices.forEach((voice, i) => voice.set(voices[i] ?? null));
  }

  whoosh(strength: number, pan: number): void {
    this.whooshes[this.next]!.trigger(strength, pan);
    this.next = 1 - this.next;
  }

  crash(speed: number): void {
    this.crunch.trigger(speed);
  }

  render(left: Float32Array, right: Float32Array, gain: number): void {
    for (const voice of this.voices) voice.render(left, right, gain * 0.72);
    for (const whoosh of this.whooshes) whoosh.render(left, right, gain);
    this.crunch.render(left, right, gain);
  }
}
