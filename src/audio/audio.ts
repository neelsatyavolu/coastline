/** Main-thread handle on the synthesiser, which runs in an audio worklet. */
import { echoFor } from './echo';
import type { SoundMessage, SoundState } from './soundscape';
import type { TrafficVoices } from './trafficDsp';
import workletUrl from './soundscape.worklet.ts?worker&url';

export interface Audio {
  update(state: SoundState): void;
  shift(direction: 'up' | 'down'): void;
  impact(strength: number): void;
  /** The voices of the vehicles around the listener. */
  traffic(voices: TrafficVoices): void;
  whoosh(strength: number, pan: number): void;
  /** What is close enough to echo off: a rock cut (0..1) or a bridge deck. */
  surroundings(walls: number, bridge: boolean): void;
  crash(speed: number): void;
  setVolume(volume: number): void;
  /** Silences everything, e.g. while paused. */
  setPaused(paused: boolean): void;
  /** Where the radio plays: it follows volume and mute, and carries on while paused. */
  getRadioInput(): GainNode | null;
}

const SILENT: Audio = {
  update() {}, shift() {}, impact() {}, traffic() {}, whoosh() {}, surroundings() {}, crash() {}, setVolume() {},
  setPaused() {}, getRadioInput: () => null,
};

/** Must be called from a click or key press so the browser allows sound. */
export async function startAudio(volume: number): Promise<Audio> {
  try {
    const context = new AudioContext({ latencyHint: 'interactive' });
    // Safari only unlocks sound if resume() is called before anything is awaited.
    const unlock = (): void => {
      if (context.state !== 'running') context.resume().catch((e) => console.warn('Sound is still locked.', e));
    };
    unlock();
    // If the browser suspends audio later, the next input brings it back.
    addEventListener('keydown', unlock);
    addEventListener('pointerdown', unlock);
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, 'soundscape', { numberOfInputs: 0, outputChannelCount: [2] });
    const master = context.createGain();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 9;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.18;
    // An early reflection gives the exhaust somewhere to echo; `surroundings` shapes it.
    const echo = context.createDelay(0.4);
    echo.delayTime.value = 0.085;
    const echoTone = context.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 1500;
    const echoLevel = context.createGain();
    echoLevel.gain.value = 0.16;
    node.connect(limiter);
    node.connect(echo).connect(echoTone).connect(echoLevel).connect(limiter);
    limiter.connect(master).connect(context.destination);
    master.gain.value = volume;
    const radio = context.createGain();
    radio.gain.value = volume;
    radio.connect(context.destination);

    const send = (message: SoundMessage): void => node.port.postMessage(message);
    let level = volume;
    let paused = false;
    let heard = -1;
    const apply = (): void => {
      master.gain.setTargetAtTime(paused ? 0 : level, context.currentTime, 0.04);
    };
    return {
      update: (state) => send({ type: 'state', state }),
      shift: (direction) => send({ type: 'shift', direction }),
      impact: (strength) => send({ type: 'impact', strength }),
      traffic: (voices) => send({ type: 'traffic', voices }),
      whoosh: (strength, pan) => send({ type: 'whoosh', strength, pan }),
      crash: (speed) => send({ type: 'crash', speed }),
      surroundings: (walls, bridge) => {
        // Only retune when the scene has changed enough to hear.
        const key = bridge ? 2 : Math.round(walls * 10) / 10;
        if (key === heard) return;
        heard = key;
        const next = echoFor(walls, bridge);
        const now = context.currentTime;
        echo.delayTime.setTargetAtTime(next.delay, now, 0.4);
        echoLevel.gain.setTargetAtTime(next.level, now, 0.25);
        echoTone.frequency.setTargetAtTime(next.tone, now, 0.25);
      },
      setVolume: (next) => {
        level = next;
        apply();
        radio.gain.setTargetAtTime(next, context.currentTime, 0.04);
      },
      setPaused: (next) => { paused = next; apply(); },
      getRadioInput: () => radio,
    };
  } catch (error) {
    console.error('Sound could not start; driving continues without it.', error);
    return SILENT;
  }
}
