/** Main-thread audio controller: single AudioWorkletNode graph, radio hook, SampleBank, mute/pause lifecycle. */

import {
  SampleBank,
  type FetchLike,
  type IdleCanceller,
  type IdleScheduler,
  type SampleMessagePort,
} from './samples/bank';
import type { WorkletMessage } from './soundscape.worklet';
import type {
  Audio,
  AudioEvent,
  AudioFrame,
  CarId,
  PoliceAudioState,
  TrafficAudioVoice,
} from './types';
import workletUrl from './soundscape.worklet.ts?worker&url';

export type { Audio } from './types';

export interface AudioHandle extends Audio {
  /** Keeps the AudioContext running in lightweight radio-passthrough mode while paused if radio is active. */
  setRadioActive(active: boolean): void;
  /** Internal sample bank (exposed for lifecycle tests and dev diagnostics). */
  readonly bank?: SampleBank;
  /** Underlying Web Audio nodes (for dev verification; never mutates the 3-node signal path). */
  readonly debugNodes?: {
    readonly context: AudioContext;
    readonly node: AudioWorkletNode;
    readonly master: GainNode;
    readonly radioInput: GainNode;
  };
}

export interface StartAudioOptions {
  readonly initialCar?: CarId | (() => CarId);
  readonly muted?: boolean;
  /** In dev builds, `?mute&samples` loads and decodes recordings while output stays silent. */
  readonly allowMutedFetch?: boolean;
  readonly baseUrl?: string;
  readonly createContext?: () => AudioContext;
  readonly createWorkletNode?: (context: AudioContext) => Promise<AudioWorkletNode>;
  readonly fetchImpl?: FetchLike;
  readonly scheduleIdle?: IdleScheduler;
  readonly cancelIdle?: IdleCanceller;
}

export const SILENT_AUDIO: AudioHandle = {
  setCar() {},
  update() {},
  traffic() {},
  police() {},
  event() {},
  getRadioInput: () => null,
  setVolume() {},
  setMuted() {},
  setPaused() {},
  setRadioActive() {},
  dispose() {},
};

const RAMP_SEC = 0.035;
const SUSPEND_DELAY_MS = 55;

/** Must be called from a user gesture (Drive / Watch click) so browsers unlock AudioContext. */
export async function startAudio(volume: number, options: StartAudioOptions = {}): Promise<AudioHandle> {
  try {
    const context = options.createContext
      ? options.createContext()
      : new AudioContext({ latencyHint: 'interactive' });

    let level = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.7;
    let muted = options.muted ?? false;
    let paused = false;
    let radioActive = false;
    let disposed = false;
    let suspendTimer: ReturnType<typeof setTimeout> | null = null;

    const unlock = (): void => {
      if (disposed || (paused && !radioActive)) return;
      if (context.state !== 'running') {
        context.resume().catch((e) => console.warn('Sound is still locked.', e));
      }
    };
    // Safari requires resume() before any await inside the user gesture.
    unlock();
    globalThis.addEventListener?.('keydown', unlock);
    globalThis.addEventListener?.('pointerdown', unlock);
    context.onstatechange = () => {
      if (!disposed && !paused && context.state === 'suspended') {
        globalThis.addEventListener?.('keydown', unlock, { once: true });
        globalThis.addEventListener?.('pointerdown', unlock, { once: true });
      }
    };

    const node = options.createWorkletNode
      ? await options.createWorkletNode(context)
      : await (async () => {
          await context.audioWorklet.addModule(workletUrl);
          return new AudioWorkletNode(context, 'soundscape', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
        })();

    // Exact 3-node Web Audio graph: radioInput -> AudioWorkletNode -> masterGain -> destination
    const radioInput = context.createGain();
    const master = context.createGain();
    const initialGain = muted ? 0 : level;
    master.gain.value = initialGain;
    radioInput.gain.value = 1;
    radioInput.connect(node);
    node.connect(master);
    master.connect(context.destination);

    const post = (message: WorkletMessage): void => {
      if (!disposed) node.port.postMessage(message);
    };

    const initialCar = typeof options.initialCar === 'function' ? options.initialCar() : options.initialCar;

    const bank = new SampleBank({
      baseUrl: options.baseUrl,
      initialCar: initialCar ?? 'gt3',
      muted,
      allowMutedFetch: options.allowMutedFetch ?? false,
      port: node.port as unknown as SampleMessagePort,
      fetchImpl: options.fetchImpl,
      decodeAudioData: (buf) => context.decodeAudioData(buf),
      scheduleIdle: options.scheduleIdle,
      cancelIdle: options.cancelIdle,
    });

    if (initialCar) post({ type: 'car', id: initialCar });
    bank.start(initialCar);

    const cancelSuspend = (): void => {
      if (suspendTimer !== null) {
        clearTimeout(suspendTimer);
        suspendTimer = null;
      }
    };

    const rampMaster = (target: number): void => {
      const now = context.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(target, now + RAMP_SEC);
    };

    const syncLifecycle = (): void => {
      if (disposed) return;
      const audibleLevel = muted ? 0 : level;
      const shouldSuspend = paused && !radioActive;

      post({ type: 'pause', paused });

      if (shouldSuspend) {
        rampMaster(0);
        cancelSuspend();
        suspendTimer = setTimeout(() => {
          suspendTimer = null;
          if (!disposed && paused && !radioActive && context.state === 'running') {
            context.suspend().catch(() => {});
          }
        }, SUSPEND_DELAY_MS);
      } else {
        cancelSuspend();
        if (context.state === 'suspended') {
          context.resume().catch(() => {});
        }
        rampMaster(audibleLevel);
      }
    };

    return {
      bank,
      debugNodes: { context, node, master, radioInput },
      setCar(id: CarId) {
        if (disposed) return;
        post({ type: 'car', id });
        bank.setCar(id);
      },
      update(frame: AudioFrame) {
        post({ type: 'frame', frame });
      },
      traffic(voices: readonly TrafficAudioVoice[]) {
        post({ type: 'traffic', voices });
      },
      police(state: PoliceAudioState) {
        post({ type: 'police', state });
      },
      event(e: AudioEvent) {
        if (paused) return;
        post({ type: 'event', event: e });
      },
      getRadioInput: () => (disposed ? null : radioInput),
      setVolume(next: number) {
        level = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 0;
        syncLifecycle();
      },
      setMuted(next: boolean) {
        muted = next;
        bank.setMuted(next);
        syncLifecycle();
      },
      setPaused(next: boolean) {
        paused = next;
        syncLifecycle();
      },
      setRadioActive(active: boolean) {
        if (radioActive === active) return;
        radioActive = active;
        if (paused) syncLifecycle();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        cancelSuspend();
        globalThis.removeEventListener?.('keydown', unlock);
        globalThis.removeEventListener?.('pointerdown', unlock);
        context.onstatechange = null;
        bank.dispose();
        try { radioInput.disconnect(); } catch { /* ignore */ }
        try { node.disconnect(); } catch { /* ignore */ }
        try { master.disconnect(); } catch { /* ignore */ }
        context.close().catch(() => {});
      },
    };
  } catch (error) {
    console.error('Sound could not start; driving continues without it.', error);
    return SILENT_AUDIO;
  }
}
