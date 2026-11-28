import { Soundscape, type SoundMessage } from './soundscape';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: unknown): void;

class SoundscapeProcessor extends AudioWorkletProcessor {
  private readonly soundscape = new Soundscape(sampleRate);

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<SoundMessage>) => this.soundscape.handle(data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = outputs[0]!;
    if (left && right) this.soundscape.render(left, right);
    return true;
  }
}

registerProcessor('soundscape', SoundscapeProcessor);
