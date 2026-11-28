/**
 * A cross-plane 6.2 L V8 synthesised firing by firing: each bank feeds its own
 * pipe, so the uneven order per bank produces the V8 burble on its own.
 */
import { Biquad, Noise, Pipe } from './dsp';

/** Which bank fires at each eighth of the two-revolution cycle. */
const BANKS = [0, 1, 1, 0, 1, 0, 0, 1] as const;
const CYLINDERS = [1, 0.84, 1.1, 0.9, 0.96, 1.12, 0.86, 1.02] as const;

export interface EngineInput {
  readonly rpm: number;
  /** Throttle reaching the engine, 0..1. */
  readonly load: number;
  /** Road speed in m/s, for transmission whine. */
  readonly speed: number;
  /** 0 outside the car, 1 in the cockpit. */
  readonly interior: number;
  readonly redline: number;
}

export type EngineEvent = 'up' | 'down';

interface Bank {
  readonly pipe: Pipe;
  burst: number;
  pulse: number;
}

export class Engine {
  private readonly noise = new Noise(0x1f3a9c71);
  private readonly banks: readonly [Bank, Bank];
  private readonly body: readonly [Biquad, Biquad];
  private readonly mid: Biquad;
  private readonly bark: Biquad;
  private readonly rasp: Biquad;
  private readonly intake: Biquad;
  private readonly tone: readonly [Biquad, Biquad];
  private readonly crack: Biquad;
  private readonly dc: readonly [Biquad, Biquad];
  /** The dog box: a steel clack through the casing on every shift. */
  private readonly gearbox: readonly [Biquad, Biquad];
  private clack = 0;
  private thud = 0;
  private thudPhase = 0;
  private lope = 0;
  private phase = 0;
  private stroke = 0;
  private whine = 0;
  private rpm = 1100;
  private load = 0;
  private cut = 0;
  private bang = 0;
  private overrun = 0;
  private snap = 0;
  private wasLoaded = false;
  private input: EngineInput = { rpm: 1100, load: 0, speed: 0, interior: 0, redline: 7500 };

  constructor(private readonly sampleRate: number) {
    const bank = (hertz: number): Bank => ({ pipe: new Pipe(sampleRate / (2 * hertz), -0.52, 0.34), burst: 0, pulse: 0 });
    this.banks = [bank(86), bank(97)];
    this.body = [new Biquad('bandpass', sampleRate, 105, 1.7), new Biquad('bandpass', sampleRate, 118, 1.7)];
    this.mid = new Biquad('bandpass', sampleRate, 290, 2.2);
    this.bark = new Biquad('bandpass', sampleRate, 720, 2);
    this.rasp = new Biquad('bandpass', sampleRate, 2100, 1.3);
    this.intake = new Biquad('bandpass', sampleRate, 500, 1.4);
    this.tone = [new Biquad('lowpass', sampleRate, 2000), new Biquad('lowpass', sampleRate, 2000)];
    this.crack = new Biquad('highpass', sampleRate, 1400, 0.8);
    this.dc = [new Biquad('highpass', sampleRate, 28), new Biquad('highpass', sampleRate, 28)];
    this.gearbox = [new Biquad('bandpass', sampleRate, 1850, 7), new Biquad('bandpass', sampleRate, 3300, 9)];
  }

  set(input: EngineInput): void {
    // Lifting off after hard running leaves unburnt fuel to pop in the pipes.
    if (this.wasLoaded && input.load < 0.1 && input.rpm > 3600) this.overrun = 1;
    if (input.load > 0.55) this.wasLoaded = true;
    else if (input.load < 0.1) this.wasLoaded = false;
    this.input = input;
  }

  trigger(event: EngineEvent): void {
    this.clack = event === 'up' ? 1 : 0.7;
    this.thud = this.clack;
    this.thudPhase = 0;
    if (event === 'up') {
      this.cut = this.sampleRate * 0.055;
      this.bang = this.input.load > 0.5 ? 1 : 0.35;
    } else {
      this.overrun = Math.max(this.overrun, 0.65);
    }
  }

  private fire(): void {
    const slot = this.stroke % 8;
    const bank = this.banks[BANKS[slot]!];
    if (this.cut > 0) return;
    // Rev limiter: drop alternate groups of firings.
    if (this.rpm > this.input.redline - 30 && this.load > 0.4 && (this.stroke >> 2) % 2 === 0) return;
    const strength = 0.55 + 0.45 * this.load;
    bank.burst += CYLINDERS[slot]! * strength * (0.9 + 0.2 * this.noise.unit());
    // A big cam idles unevenly; the lumps smooth out as the revs climb.
    this.lope = (this.noise.unit() - 0.5) * 0.09 * Math.max(0, 1 - (this.rpm - 900) / 1200);
    if (this.bang > 0) {
      bank.burst += 2.6 * this.bang;
      this.snap += this.bang * 0.8;
      this.bang = 0;
    }
  }

  /** Adds the engine to the two output channels. */
  render(left: Float32Array, right: Float32Array, gain: number): void {
    const { sampleRate, input } = this;
    const rate = input.rpm / 7500;
    const cutoff = 520 + input.rpm * (0.28 + 0.5 * input.load) * (1 - 0.35 * input.interior);
    for (const filter of this.tone) filter.set(cutoff, 0.8);
    this.intake.set(260 + input.rpm * 0.13, 1.5);
    this.bark.set(520 + input.rpm * 0.06, 1.8);

    for (let i = 0; i < left.length; i++) {
      this.rpm += (input.rpm - this.rpm) * 0.0016;
      this.load += (input.load - this.load) * 0.002;
      const firingRate = (this.rpm / 60) * 4;
      this.phase += (firingRate * (1 + this.lope)) / sampleRate;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.fire();
        this.stroke = (this.stroke + 1) % 8;
      }
      if (this.cut > 0) this.cut--;

      if (this.overrun > 0.02) {
        this.overrun *= 1 - 1.4 / sampleRate;
        if (this.load < 0.15 && this.rpm > 2600 && this.noise.unit() < (this.overrun * 17) / sampleRate) {
          const size = 0.35 + this.noise.unit() * this.noise.unit() * 1.5;
          this.banks[this.noise.unit() < 0.5 ? 0 : 1].burst += size * 1.8;
          this.snap += size * 0.5;
        }
      }

      // Each pulse lasts a fraction of the firing interval, never under a millisecond.
      const attack = Math.max(0.05, Math.min(0.5, firingRate / (sampleRate * 0.16)));
      const release = 1 - Math.max(1 / (sampleRate * 0.006), (firingRate * 4.2) / sampleRate);
      const gritty = 0.28 + 0.4 * this.load;
      const hiss = this.noise.next();
      let sumLeft = 0;
      let sumRight = 0;
      let pressure = 0;
      for (let b = 0; b < 2; b++) {
        const bank = this.banks[b as 0 | 1];
        bank.burst *= release;
        bank.pulse += (bank.burst - bank.pulse) * attack;
        pressure += bank.pulse;
        const exhaust = bank.pipe.run(bank.pulse * (1 + hiss * gritty));
        // The pipes' own boom fades as revs rise, letting the pitch climb.
        const shaped = this.body[b as 0 | 1].run(exhaust) * (2 - 1.35 * rate) + exhaust * 0.22;
        if (b === 0) { sumLeft += shaped * 0.78; sumRight += shaped * 0.42; }
        else { sumRight += shaped * 0.78; sumLeft += shaped * 0.42; }
      }
      const both = (sumLeft + sumRight) * 0.5;
      const colour = this.mid.run(both) * (0.9 + 0.5 * this.load)
        + this.bark.run(both) * (0.55 + 1.5 * this.load * rate)
        + this.rasp.run(both * both * Math.sign(both)) * (0.25 + 1.4 * this.load * rate * rate);
      const roar = this.intake.run(hiss) * pressure * this.load * rate * (0.35 + 0.55 * input.interior);

      // Straight-cut gears sing with road speed, loudest from inside.
      this.whine += (input.speed * 27) / sampleRate;
      if (this.whine > 1) this.whine -= 1;
      const gears = (Math.sin(this.whine * 6.2831853) + 0.4 * Math.sin(this.whine * 12.566371))
        * Math.min(1, input.speed / 35) * (0.006 + 0.022 * input.interior) * (0.5 + 0.5 * this.load);

      this.snap *= 1 - 220 / sampleRate;
      const pop = this.crack.run(hiss * this.snap) * 0.5;

      // A tone locked to the firing order gives the howl near the top of the range.
      const turn = this.phase * 6.2831853;
      const howl = (Math.sin(turn) + 0.55 * Math.sin(turn * 2) + 0.28 * Math.sin(turn * 3))
        * rate * rate * (0.12 + 0.5 * this.load);

      this.clack *= 1 - 130 / sampleRate;
      this.thud *= 1 - 38 / sampleRate;
      this.thudPhase += (74 * 6.2831853) / sampleRate;
      const steel = this.clack * this.clack * hiss;
      const shift = (this.gearbox[0].run(steel) * 1.5 + this.gearbox[1].run(steel)) * (0.35 + 0.65 * input.interior)
        + Math.sin(this.thudPhase) * this.thud * this.thud * (0.08 + 0.14 * input.interior);

      const drive = 1.15 + 2.2 * this.load;
      const loudness = (0.6 + 0.2 * this.load + 0.18 * rate) * gain;
      const outLeft = this.dc[0].run(this.tone[0].run(Math.tanh((sumLeft + colour + roar + howl) * drive * 0.55)));
      const outRight = this.dc[1].run(this.tone[1].run(Math.tanh((sumRight + colour + roar + howl) * drive * 0.55)));
      left[i] = left[i]! + (outLeft * 0.9 + gears + pop + shift) * loudness;
      right[i] = right[i]! + (outRight * 0.9 + gears + pop + shift) * loudness;
    }
  }
}
