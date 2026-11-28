/** Things that happen now and then along the shore: breaking waves and gulls calling. */
import { Biquad, Noise } from './dsp';

const CRY_SECONDS = 0.34;
const CRY_SPACING = 0.46;
const TURN = Math.PI * 2;

export class Coast {
  private readonly noise = new Noise(0x643c9869);
  private readonly chance = new Noise(0x66334873);
  private readonly body: Biquad;
  private readonly spray: Biquad;
  /** Seconds until the next wave, and since the current one began. */
  private nextWave = 1.5;
  private wave = 99;
  private waveSize = 1;
  private nextFlock = 3;
  private cry = 99;
  private cries = 0;
  private pitch = 1;
  private phase = 0;

  constructor(private readonly sampleRate: number) {
    this.body = new Biquad('lowpass', sampleRate, 700, 0.6);
    this.spray = new Biquad('bandpass', sampleRate, 3200, 0.5);
  }

  /** Adds a block; `level` is how much of the shore can be heard, `pan` where it lies. */
  render(left: Float32Array, right: Float32Array, level: number, pan: number): void {
    const step = 1 / this.sampleRate;
    const seaRight = 0.5 + 0.45 * pan;
    const gullRight = 0.5 + 0.3 * pan;
    for (let i = 0; i < left.length; i++) {
      this.nextWave -= step;
      if (this.nextWave <= 0) {
        this.wave = 0;
        this.waveSize = 0.6 + 0.4 * this.chance.unit();
        this.nextWave = 5 + 6 * this.chance.unit();
      }
      this.wave += step;
      // A quick build as the crest topples, then a long wash up the beach.
      const swell = this.wave < 0.7 ? (this.wave / 0.7) ** 2 : Math.exp(-(this.wave - 0.7) / 1.5);
      const a = this.noise.next();
      const crash = (this.body.run(a) * 1.4 + this.spray.run(a) * 0.5 * Math.min(1, this.wave)) * swell * this.waveSize * 0.2;

      this.nextFlock -= step;
      if (this.nextFlock <= 0) {
        this.cries = 2 + Math.floor(this.chance.unit() * 3);
        this.cry = CRY_SPACING;
        this.pitch = 0.85 + 0.35 * this.chance.unit();
        this.nextFlock = 7 + 13 * this.chance.unit();
      }
      this.cry += step;
      if (this.cry >= CRY_SPACING && this.cries > 0) {
        this.cry = 0;
        this.cries--;
      }
      let gull = 0;
      if (this.cry < CRY_SECONDS) {
        const t = this.cry / CRY_SECONDS;
        // The call leaps up, then falls away.
        const hertz = this.pitch * (t < 0.18 ? 1100 + 3600 * t : 1750 - 900 * (t - 0.18));
        this.phase = (this.phase + hertz * step) % 1;
        const voice = Math.sin(TURN * this.phase) + 0.45 * Math.sin(2 * TURN * this.phase) + 0.2 * Math.sin(3 * TURN * this.phase);
        gull = voice * Math.sin(Math.PI * t) ** 0.6 * 0.05;
      }
      left[i] = left[i]! + (crash * (1 - seaRight) + gull * (1 - gullRight)) * level;
      right[i] = right[i]! + (crash * seaRight + gull * gullRight) * level;
    }
  }
}
