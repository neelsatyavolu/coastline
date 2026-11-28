/** Small signal-processing blocks shared by the synthesised sounds. */

export class Noise {
  private state: number;

  constructor(seed = 0x2545f491) {
    this.state = seed | 1;
  }

  /** White noise in [-1, 1). */
  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x;
    return x / 2147483648;
  }

  /** Uniform in [0, 1). */
  unit(): number {
    return (this.next() + 1) / 2;
  }
}

type FilterKind = 'lowpass' | 'highpass' | 'bandpass';

/** RBJ biquad; `bandpass` has unity gain at its centre. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  constructor(
    private readonly kind: FilterKind,
    private readonly sampleRate: number,
    frequency: number,
    q = 0.707,
  ) {
    this.set(frequency, q);
  }

  set(frequency: number, q = 0.707): void {
    const w = (2 * Math.PI * Math.min(frequency, this.sampleRate * 0.45)) / this.sampleRate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    if (this.kind === 'bandpass') {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    } else {
      const edge = this.kind === 'lowpass' ? 1 - cos : 1 + cos;
      this.b0 = edge / 2 / a0;
      this.b1 = (this.kind === 'lowpass' ? edge : -edge) / a0;
      this.b2 = this.b0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(input: number): number {
    const output = this.b0 * input + this.z1;
    this.z1 = this.b1 * input - this.a1 * output + this.z2;
    this.z2 = this.b2 * input - this.a2 * output;
    return output;
  }
}

/** A pipe: a delay with a damped, inverting reflection. */
export class Pipe {
  private readonly buffer: Float32Array;
  private at = 0;
  private damped = 0;

  constructor(length: number, private readonly reflection: number, private readonly damping: number) {
    this.buffer = new Float32Array(Math.max(2, Math.round(length)));
  }

  run(input: number): number {
    this.damped += (this.buffer[this.at]! - this.damped) * this.damping;
    const output = input + this.damped * this.reflection;
    this.buffer[this.at] = output;
    this.at = (this.at + 1) % this.buffer.length;
    return output;
  }
}
