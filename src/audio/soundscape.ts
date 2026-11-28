import { Ambient, type AmbientInput } from './ambientDsp';
import { Engine, type EngineInput } from './engineDsp';
import { TrafficAudio, type TrafficVoices } from './trafficDsp';

export type SoundState = EngineInput & AmbientInput;

export type SoundMessage =
  | { readonly type: 'state'; readonly state: SoundState }
  | { readonly type: 'shift'; readonly direction: 'up' | 'down' }
  | { readonly type: 'impact'; readonly strength: number }
  | { readonly type: 'traffic'; readonly voices: TrafficVoices }
  | { readonly type: 'whoosh'; readonly strength: number; readonly pan: number }
  | { readonly type: 'crash'; readonly speed: number };

/** The whole mix, independent of the Web Audio API so it can be tested. */
export class Soundscape {
  private readonly engine: Engine;
  private readonly ambient: Ambient;
  private readonly traffic: TrafficAudio;

  constructor(sampleRate: number) {
    this.engine = new Engine(sampleRate);
    this.ambient = new Ambient(sampleRate);
    this.traffic = new TrafficAudio(sampleRate);
  }

  handle(message: SoundMessage): void {
    if (message.type === 'state') {
      this.engine.set(message.state);
      this.ambient.set(message.state);
    } else if (message.type === 'shift') {
      this.engine.trigger(message.direction);
    } else if (message.type === 'impact') {
      this.ambient.impact(message.strength);
    } else if (message.type === 'traffic') {
      this.traffic.set(message.voices);
    } else if (message.type === 'whoosh') {
      this.traffic.whoosh(message.strength, message.pan);
    } else {
      this.traffic.crash(message.speed);
    }
  }

  render(left: Float32Array, right: Float32Array): void {
    left.fill(0);
    right.fill(0);
    this.engine.render(left, right, 0.62);
    this.ambient.render(left, right, 0.6);
    this.traffic.render(left, right, 0.6);
    for (let i = 0; i < left.length; i++) {
      left[i] = Math.tanh(left[i]!);
      right[i] = Math.tanh(right[i]!);
    }
  }
}
