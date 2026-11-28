/** Thin AudioWorkletProcessor hosting the unified pure-TS Coastline SoundGraph. */

import { createGameGraph } from './mixer/gameGraph';
import type { WorkletSampleMessage } from './samples/bank';
import type { AudioEvent, AudioFrame, CarId, PoliceAudioState, TrafficAudioVoice } from './types';

export type WorkletMessage =
  | { readonly type: 'frame'; readonly frame: AudioFrame }
  | { readonly type: 'car'; readonly id: CarId }
  | { readonly type: 'traffic'; readonly voices: readonly TrafficAudioVoice[] }
  | { readonly type: 'police'; readonly state: PoliceAudioState }
  | { readonly type: 'event'; readonly event: AudioEvent }
  | { readonly type: 'pause'; readonly paused: boolean }
  | { readonly type: 'stats' }
  | WorkletSampleMessage;

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: unknown): void;

class SoundscapeProcessor extends AudioWorkletProcessor {
  private readonly graph = createGameGraph(sampleRate, 128);
  private paused = false;
  private pauseEnv = 1;
  private readonly pauseStep = 1 / Math.max(1, Math.round(0.035 * sampleRate));
  private quanta = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<WorkletMessage>) => this.handle(data);
  }

  private handle(msg: WorkletMessage): void {
    switch (msg.type) {
      case 'frame':
        this.graph.setFrame(msg.frame);
        break;
      case 'car':
        this.graph.setCar(msg.id);
        break;
      case 'traffic':
        this.graph.setTraffic(msg.voices);
        break;
      case 'police':
        this.graph.setPolice(msg.state);
        break;
      case 'event':
        if (!this.paused) this.graph.handleEvent(msg.event);
        break;
      case 'pause':
        this.paused = msg.paused;
        break;
      case 'sample:load':
        this.graph.samples.loadSample(msg.sample);
        break;
      case 'sample:unloadCar':
        this.graph.samples.unloadCar(msg.car);
        break;
      case 'sample:unload':
        this.graph.samples.unloadSample(msg.id);
        break;
      case 'stats':
        this.port.postMessage({
          type: 'stats',
          quanta: this.quanta,
          decodedBytes: this.graph.samples.getDecodedBytes(),
          activeVoices: this.graph.samples.activeVoiceCount(),
          car: this.graph.getCar(),
        });
        break;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const outL = out?.[0];
    const outR = out?.[1];
    if (!outL || !outR) return true;
    this.quanta++;

    const in0 = inputs[0];
    const radioL = in0 && in0.length > 0 ? in0[0] : undefined;
    const radioR = in0 && in0.length > 1 ? in0[1] : radioL;
    const n = outL.length;

    if (this.paused) {
      if (this.pauseEnv > 1e-4) {
        this.graph.render(outL, outR);
        let env = this.pauseEnv;
        const step = this.pauseStep;
        for (let i = 0; i < n; i++) {
          env = env > step ? env - step : 0;
          const rL = radioL ? radioL[i]! : 0;
          const rR = radioR ? radioR[i]! : 0;
          outL[i] = outL[i]! * env + rL;
          outR[i] = outR[i]! * env + rR;
        }
        this.pauseEnv = env;
      } else if (radioL) {
        for (let i = 0; i < n; i++) {
          outL[i] = radioL[i]!;
          outR[i] = radioR ? radioR[i]! : radioL[i]!;
        }
      } else {
        outL.fill(0);
        outR.fill(0);
      }
      return true;
    }

    this.graph.render(outL, outR, radioL, radioR);
    if (this.pauseEnv < 1) {
      let env = this.pauseEnv;
      const step = this.pauseStep;
      for (let i = 0; i < n; i++) {
        env = env + step < 1 ? env + step : 1;
        outL[i] = outL[i]! * env;
        outR[i] = outR[i]! * env;
      }
      this.pauseEnv = env;
    }
    return true;
  }
}

registerProcessor('soundscape', SoundscapeProcessor);
