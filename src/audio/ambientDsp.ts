/** Everything that isn't the engine: tyres, wind, road, gravel, rail and surf. */
import { Coast } from './coastDsp';
import { Biquad, Noise } from './dsp';

/** Spacing of the grooves milled outside the edge lines, metres. */
const GROOVE = 0.32;
/** Share of each groove the tyre spends striking it, and that pulse's average. */
const STRIKE = 1 / 2.4;
const STRIKE_MEAN = STRIKE / 2;

export interface AmbientInput {
  readonly speed: number;
  readonly slip: number;
  readonly offroad: number;
  readonly scrape: number;
  /** A wheel on a rumble strip: -1 the left side, 1 the right, 0 neither. */
  readonly rumble: number;
  readonly interior: number;
  /** Direction of the ocean from the listener, -1 left to 1 right. */
  readonly seaPan: number;
}

const QUIET: AmbientInput = { speed: 0, slip: 0, offroad: 0, scrape: 0, rumble: 0, interior: 0, seaPan: 1 };

export class Ambient {
  private readonly noise = new Noise(0x6b8b4567);
  private readonly other = new Noise(0x327b23c6);
  private readonly squealLow: Biquad;
  private readonly squealHigh: Biquad;
  private readonly squealBody: Biquad;
  private readonly strip: Biquad;
  private readonly coast: Coast;
  private groove = 0;
  private stripLevel = 0;
  private stripSide = 0;
  private drift = 0;
  private readonly roar: Biquad;
  private readonly windLeft: Biquad;
  private readonly windRight: Biquad;
  private readonly gravel: Biquad;
  private readonly metal: Biquad;
  private readonly ring: readonly [Biquad, Biquad];
  private readonly surf: Biquad;
  private readonly foam: Biquad;
  private readonly thump: Biquad;
  private smooth: AmbientInput = QUIET;
  private input: AmbientInput = QUIET;
  private time = 0;
  private wobble = 0;
  private pebble = 0;
  private hit = 0;
  private hitPhase = 0;
  private brown = 0;

  constructor(private readonly sampleRate: number) {
    const make = (kind: 'lowpass' | 'highpass' | 'bandpass', f: number, q: number): Biquad =>
      new Biquad(kind, sampleRate, f, q);
    this.squealLow = make('bandpass', 760, 9);
    this.squealHigh = make('bandpass', 1450, 11);
    this.squealBody = make('bandpass', 1020, 3);
    this.strip = make('lowpass', 520, 1.1);
    this.coast = new Coast(sampleRate);
    this.roar = make('lowpass', 190, 0.7);
    this.windLeft = make('bandpass', 500, 0.6);
    this.windRight = make('bandpass', 560, 0.6);
    this.gravel = make('bandpass', 1900, 0.8);
    this.metal = make('bandpass', 3100, 2.2);
    this.ring = [make('bandpass', 640, 30), make('bandpass', 1730, 40)];
    this.surf = make('lowpass', 520, 0.6);
    this.foam = make('highpass', 2400, 0.5);
    this.thump = make('lowpass', 900, 0.7);
  }

  set(input: AmbientInput): void {
    this.input = input;
  }

  impact(strength: number): void {
    this.hit = Math.min(1.4, 0.3 + strength * 0.1);
    this.hitPhase = 0;
  }

  render(left: Float32Array, right: Float32Array, gain: number): void {
    const { sampleRate, input } = this;
    const block = left.length / sampleRate;
    const ease = 1 - Math.exp(-block * 14);
    const mix = (a: number, b: number): number => a + (b - a) * ease;
    const s = this.smooth;
    this.smooth = {
      speed: mix(s.speed, input.speed), slip: mix(s.slip, input.slip), offroad: mix(s.offroad, input.offroad),
      // The strip starts and stops at once; smoothing would blur it.
      scrape: mix(s.scrape, input.scrape), rumble: input.rumble, interior: mix(s.interior, input.interior), seaPan: mix(s.seaPan, input.seaPan),
    };
    const v = this.smooth;
    const pace = Math.min(1.2, v.speed / 70);
    this.wobble += (this.other.next() - this.wobble) * 0.06;
    // A slow wander in pitch, as grip comes and goes.
    this.drift += (this.noise.next() - this.drift) * 0.004;
    const wander = 1 + Math.max(-0.12, Math.min(0.12, this.drift * 2.5));
    this.squealLow.set((700 + 120 * v.slip + this.wobble * 90) * wander, 9);
    this.squealHigh.set((1360 + 210 * v.slip + this.wobble * 160) * wander, 11);
    this.squealBody.set((940 + 140 * v.slip) / wander, 3);
    this.windLeft.set(260 + v.speed * 13, 0.55);
    this.windRight.set(300 + v.speed * 14, 0.55);
    this.roar.set(120 + v.speed * 2.2, 0.8);
    const outside = 1 - 0.55 * v.interior;
    const squealGain = Math.pow(v.slip, 1.4) * Math.min(1, v.speed / 8) * 0.85 * (1 - 0.35 * v.interior);
    const windGain = pace * pace * 0.55 * outside;
    const roadGain = Math.min(1, v.speed / 30) * (0.3 + 0.25 * v.interior) * (1 - v.offroad * 0.5);
    const gravelGain = v.offroad * Math.min(1, v.speed / 18);
    const scrapeGain = v.scrape > 0 ? Math.min(0.7, 0.2 + v.scrape / 60) : 0;
    // The sea is heard when slow; at speed the wind covers it.
    const seaGain = 0.2 * Math.max(0.12, 1 - v.speed / 40) * (1 - 0.7 * v.interior);
    const seaRight = 0.55 + 0.45 * v.seaPan;
    const stripGain = v.rumble === 0 ? 0 : Math.min(1, v.speed / 6) * 0.5;
    if (v.rumble !== 0) this.stripSide = v.rumble;
    const stripRight = 0.62 + 0.38 * this.stripSide;
    const grooves = v.speed / GROOVE / sampleRate;

    for (let i = 0; i < left.length; i++) {
      const a = this.noise.next();
      const b = this.other.next();
      this.time += 1 / sampleRate;
      this.brown = this.brown * 0.995 + a * 0.07;

      const squeal = (this.squealLow.run(a) * 1.9 + this.squealHigh.run(a) * 1.4
        + this.squealBody.run(a) * 0.9) * squealGain;
      this.groove = (this.groove + grooves) % 1;
      const knock = Math.max(0, 1 - this.groove / STRIKE);
      // A few milliseconds of ramp, so meeting the strip does not click.
      this.stripLevel += (stripGain - this.stripLevel) * 0.006;
      const buzz = this.strip.run(a * 0.8 * knock + (knock - STRIKE_MEAN) * 0.9) * this.stripLevel;
      const road = this.roar.run(this.brown) * roadGain;
      if (gravelGain > 0.01 && this.noise.unit() < (30 + v.speed * 14) / sampleRate) this.pebble = this.other.unit();
      this.pebble *= 0.992;
      const gravel = this.gravel.run(a * (0.25 + this.pebble * 2.2)) * gravelGain * 0.7;

      this.hit *= 1 - 7 / sampleRate;
      this.hitPhase += (58 / sampleRate) * 6.2831853;
      const burst = this.thump.run(a) * this.hit * this.hit;
      const thud = Math.sin(this.hitPhase) * this.hit * 0.55 + burst * 0.8;
      const excite = a * (scrapeGain * 0.5 + this.hit * this.hit * 0.45);
      const rail = this.metal.run(a) * scrapeGain * (0.6 + 0.4 * Math.abs(this.wobble) * 8)
        + this.ring[0].run(excite) * 1.7 + this.ring[1].run(excite) * 1.3;

      // Two slow swells that never quite line up.
      const swell = 0.35 + 0.4 * Math.max(0, Math.sin(this.time * 0.61)) ** 2
        + 0.25 * Math.max(0, Math.sin(this.time * 0.37 + 2.1)) ** 3;
      const sea = (this.surf.run(b) * 1.5 + this.foam.run(b) * 0.14 * swell) * swell * seaGain;

      const centre = squeal + road + gravel + thud + rail * 0.5;
      left[i] = left[i]! + (centre + buzz * (1.24 - stripRight) + this.windLeft.run(a) * windGain + sea * (1.1 - seaRight)) * gain;
      right[i] = right[i]! + (centre + buzz * stripRight + this.windRight.run(b) * windGain + sea * seaRight) * gain;
    }
    // Waves and gulls carry less over wind noise and into the cabin.
    this.coast.render(left, right, Math.max(0.15, 1 - v.speed / 35) * (1 - 0.75 * v.interior) * gain, v.seaPan);
  }
}
