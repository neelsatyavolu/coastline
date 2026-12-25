import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { startAudio } from '../src/audio/audio';
import { createGameGraph } from '../src/audio/mixer/gameGraph';
import { SoundGraph } from '../src/audio/mixer/graph';
import type { WorkletMessage } from '../src/audio/soundscape.worklet';
import {
  defaultAudioFrame,
  type CarId,
  type LoadedSample,
  type SampleManifest,
} from '../src/audio/types';
import { EnvDsp } from '../src/audio/world/envDsp';

const RATE = 48_000;
const MANIFEST: SampleManifest = JSON.parse(
  readFileSync(join(process.cwd(), 'public/assets/audio/manifest.json'), 'utf8'),
);

interface FakeGainNode {
  gain: {
    value: number;
    cancelScheduledValues: ReturnType<typeof vi.fn>;
    setValueAtTime: ReturnType<typeof vi.fn>;
    linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

function createFakeAudioEnv() {
  let state: AudioContextState = 'running';
  let activeNodes = 0;
  const posted: WorkletMessage[] = [];
  const gains: FakeGainNode[] = [];
  const suspend = vi.fn(async () => {
    state = 'suspended';
  });
  const resume = vi.fn(async () => {
    state = 'running';
  });
  const close = vi.fn(async () => {
    state = 'closed';
  });

  const makeGain = (): FakeGainNode => {
    activeNodes++;
    const g: FakeGainNode = {
      gain: {
        value: 1,
        cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn((v: number) => {
          g.gain.value = v;
        }),
        linearRampToValueAtTime: vi.fn((v: number) => {
          g.gain.value = v;
        }),
      },
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        activeNodes--;
      }),
    };
    gains.push(g);
    return g;
  };

  const context = {
    get state() {
      return state;
    },
    currentTime: 0,
    destination: {},
    onstatechange: null as (() => void) | null,
    createGain: vi.fn(makeGain),
    suspend,
    resume,
    close,
    decodeAudioData: vi.fn(async () => ({
      sampleRate: RATE,
      numberOfChannels: 1,
      length: 4096,
      getChannelData: () => new Float32Array(4096),
    })),
  } as unknown as AudioContext;

  const createWorkletNode = async () => {
    activeNodes++;
    return {
      port: {
        postMessage(msg: WorkletMessage) {
          posted.push(msg);
        },
        onmessage: null,
      },
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        activeNodes--;
      }),
    } as unknown as AudioWorkletNode;
  };

  return {
    context,
    createWorkletNode,
    posted,
    gains,
    suspend,
    resume,
    close,
    getActiveNodes: () => activeNodes,
  };
}

function makeFakeFetch(urls: string[]) {
  return async (input: string) => {
    urls.push(input);
    if (input.endsWith('manifest.json')) {
      return {
        ok: true,
        status: 200,
        json: async () => MANIFEST,
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      arrayBuffer: async () => new ArrayBuffer(128),
    };
  };
}

describe('audio lifecycle & S6 cutover invariants', () => {
  it('fetches only shared assets and the active car engine pack on startAudio', async () => {
    const env = createFakeAudioEnv();
    const urls: string[] = [];
    const idleQueue: Array<() => void> = [];

    const handle = await startAudio(0.7, {
      initialCar: 'gt3',
      muted: false,
      createContext: () => env.context,
      createWorkletNode: env.createWorkletNode,
      fetchImpl: makeFakeFetch(urls),
      scheduleIdle: (cb) => {
        idleQueue.push(cb);
        return idleQueue.length;
      },
      cancelIdle: () => {},
    });

    // Drain idle loader + microtasks
    for (let pass = 0; pass < 40; pass++) {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      while (idleQueue.length > 0) idleQueue.shift()!();
    }

    expect(urls.some((u) => u.endsWith('manifest.json'))).toBe(true);
    expect(urls.some((u) => u.includes('cars/gt3_'))).toBe(true);
    expect(urls.some((u) => u.includes('cars/vanquish_'))).toBe(false);
    expect(urls.some((u) => u.includes('cars/765lt_'))).toBe(false);

    handle.dispose();
  });

  it('makes zero sample fetches when muted (?mute), but fetches silently when allowMutedFetch (?mute&samples) is set', async () => {
    const envMuted = createFakeAudioEnv();
    const mutedUrls: string[] = [];
    const mutedHandle = await startAudio(0.8, {
      initialCar: 'gt3',
      muted: true,
      allowMutedFetch: false,
      createContext: () => envMuted.context,
      createWorkletNode: envMuted.createWorkletNode,
      fetchImpl: makeFakeFetch(mutedUrls),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(mutedUrls).toHaveLength(0);
    // master gain is index 1 (radioInput=0, master=1)
    expect(envMuted.gains[1]!.gain.value).toBe(0);
    mutedHandle.dispose();

    const envDev = createFakeAudioEnv();
    const devUrls: string[] = [];
    const devHandle = await startAudio(0.8, {
      initialCar: 'gt3',
      muted: true,
      allowMutedFetch: true,
      createContext: () => envDev.context,
      createWorkletNode: envDev.createWorkletNode,
      fetchImpl: makeFakeFetch(devUrls),
      scheduleIdle: (cb) => {
        cb();
        return 1;
      },
      cancelIdle: () => {},
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(devUrls.some((u) => u.endsWith('manifest.json'))).toBe(true);
    expect(envDev.gains[1]!.gain.value).toBe(0);
    devHandle.dispose();
  });

  it('ramps master gain to 0 and suspends AudioContext on pause when radio is off, but keeps context running when radio is active', async () => {
    const env = createFakeAudioEnv();
    const handle = await startAudio(0.75, {
      initialCar: 'gt3',
      muted: false,
      createContext: () => env.context,
      createWorkletNode: env.createWorkletNode,
      fetchImpl: makeFakeFetch([]),
    });

    // Pause with radio OFF -> ramps master gain to 0 and suspends within 150 ms
    handle.setPaused(true);
    expect(env.gains[1]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
    await new Promise((r) => setTimeout(r, 90));
    expect(env.suspend).toHaveBeenCalledTimes(1);
    expect(env.context.state).toBe('suspended');

    // Resume -> resumes context and restores gain
    handle.setPaused(false);
    expect(env.resume).toHaveBeenCalled();
    expect(env.gains[1]!.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.75, expect.any(Number));

    // Pause with radio ACTIVE -> does NOT suspend AudioContext, posts pause=true so worklet passes radio through
    handle.setRadioActive(true);
    handle.setPaused(true);
    await new Promise((r) => setTimeout(r, 90));
    expect(env.suspend).toHaveBeenCalledTimes(1);
    expect(env.posted.some((m) => m.type === 'pause' && m.paused)).toBe(true);
    expect(env.gains[1]!.gain.value).toBeCloseTo(0.75, 4);

    handle.dispose();
  });

  it('drops menu and UI events while paused so they never queue and burst on resume', async () => {
    const env = createFakeAudioEnv();
    const handle = await startAudio(0.75, {
      initialCar: 'gt3',
      muted: false,
      createContext: () => env.context,
      createWorkletNode: env.createWorkletNode,
      fetchImpl: makeFakeFetch([]),
    });

    // Paused with radio off
    handle.setPaused(true);
    handle.event({ type: 'ui', cue: 'hover' });
    handle.event({ type: 'ui', cue: 'click' });
    handle.event({ type: 'ui', cue: 'paint' });
    handle.event({ type: 'ui', cue: 'carStart' });
    expect(env.posted.filter((m) => m.type === 'event')).toHaveLength(0);

    // Paused with radio active
    handle.setRadioActive(true);
    handle.event({ type: 'ui', cue: 'hover' });
    handle.event({ type: 'ui', cue: 'click' });
    expect(env.posted.filter((m) => m.type === 'event')).toHaveLength(0);

    // Resumed -> events flow immediately again
    handle.setPaused(false);
    handle.event({ type: 'ui', cue: 'click' });
    expect(env.posted.filter((m) => m.type === 'event')).toHaveLength(1);

    handle.dispose();

    // Worklet processor itself must also ignore events received while paused
    type ProcessorCtor = new () => {
      port: { onmessage: ((ev: { data: WorkletMessage }) => void) | null; postMessage: (msg: unknown) => void };
      process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
    };
    const g = globalThis as Record<string, unknown>;
    const prevSr = g.sampleRate;
    const prevBase = g.AudioWorkletProcessor;
    const prevReg = g.registerProcessor;
    let ProcessorClass: ProcessorCtor | undefined;
    try {
      g.sampleRate = RATE;
      g.AudioWorkletProcessor = class {
        port = { onmessage: null as ((ev: { data: WorkletMessage }) => void) | null, postMessage: vi.fn() };
      };
      g.registerProcessor = (_name: string, ctor: ProcessorCtor) => {
        ProcessorClass = ctor;
      };
      vi.resetModules();
      await import('../src/audio/soundscape.worklet');
    } finally {
      g.sampleRate = prevSr;
      g.AudioWorkletProcessor = prevBase;
      g.registerProcessor = prevReg;
    }
    expect(ProcessorClass).toBeDefined();

    const makeProcessor = (withPausedEvents: boolean): Float32Array => {
      const proc = new ProcessorClass!();
      const send = (data: WorkletMessage) => proc.port.onmessage?.({ data });
      send({ type: 'car', id: 'taycan' });
      send({ type: 'frame', frame: defaultAudioFrame() });
      const l = new Float32Array(128);
      const r = new Float32Array(128);
      // Warm up and then pause until pauseEnv reaches 0
      for (let i = 0; i < 40; i++) proc.process([], [[l, r]]);
      send({ type: 'pause', paused: true });
      for (let i = 0; i < 40; i++) proc.process([], [[l, r]]);
      if (withPausedEvents) {
        for (let k = 0; k < 6; k++) {
          send({ type: 'event', event: { type: 'ui', cue: 'click' } });
          send({ type: 'event', event: { type: 'ui', cue: 'paint' } });
          send({ type: 'event', event: { type: 'ui', cue: 'carStart' } });
        }
      }
      send({ type: 'pause', paused: false });
      const resumed = new Float32Array(128 * 40);
      for (let i = 0; i < 40; i++) {
        proc.process([], [[l, r]]);
        resumed.set(l, i * 128);
      }
      return resumed;
    };

    const clean = makeProcessor(false);
    const afterPausedClicks = makeProcessor(true);
    let maxDiff = 0;
    for (let i = 0; i < clean.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(afterPausedClicks[i]! - clean[i]!));
    }
    expect(maxDiff).toBeLessThan(1e-6);
  });

  it('uses the current car if a car switch happens before the worklet finishes loading', async () => {
    const env = createFakeAudioEnv();
    const urls: string[] = [];
    const idleQueue: Array<() => void> = [];
    let currentCar: CarId = 'gt3';
    let finishWorklet!: () => void;
    const workletReady = new Promise<void>((resolve) => {
      finishWorklet = resolve;
    });

    const pending = startAudio(0.7, {
      initialCar: () => currentCar,
      muted: false,
      createContext: () => env.context,
      createWorkletNode: async () => {
        await workletReady;
        return env.createWorkletNode();
      },
      fetchImpl: makeFakeFetch(urls),
      scheduleIdle: (cb) => {
        idleQueue.push(cb);
        return idleQueue.length;
      },
      cancelIdle: () => {},
    });

    // Player switches car before AudioWorklet finishes loading
    currentCar = 'vanquish';
    finishWorklet();
    const handle = await pending;

    for (let pass = 0; pass < 40; pass++) {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      while (idleQueue.length > 0) idleQueue.shift()!();
    }

    const carMsgs = env.posted.filter((m): m is Extract<WorkletMessage, { type: 'car' }> => m.type === 'car');
    expect(carMsgs.at(-1)?.id).toBe('vanquish');
    expect(urls.some((u) => u.includes('cars/vanquish_'))).toBe(true);
    expect(urls.some((u) => u.includes('cars/gt3_'))).toBe(false);

    handle.dispose();
  });

  it('leaves node count unchanged and decoded sample bytes <= 48 MB across 40 setCar cycles', async () => {
    const env = createFakeAudioEnv();
    const cars: CarId[] = ['gt3', 'vanquish', 'emira', 'taycan', 'p1', '765lt', 'w1', 'nevera', 'one1', 'jesko', 'gt3rs', 'f296', 'supra', 'czinger', 'valkyrie', '918', 'laferrari', 'huayra', 'rb19', 'm4gt3', '720s', 'revuelto', 'patrol', 'hellcat'];
    const handle = await startAudio(0.7, {
      initialCar: 'gt3',
      muted: false,
      createContext: () => env.context,
      createWorkletNode: env.createWorkletNode,
      fetchImpl: makeFakeFetch([]),
      scheduleIdle: (cb) => {
        cb();
        return 1;
      },
      cancelIdle: () => {},
    });

    const nodesBefore = env.getActiveNodes();
    for (let i = 0; i < 40; i++) {
      handle.setCar(cars[i % cars.length]!);
      await Promise.resolve();
    }
    await new Promise((r) => setTimeout(r, 20));

    expect(env.getActiveNodes() - nodesBefore).toBe(0);
    expect(handle.bank!.getTotalDecodedBytes()).toBeLessThanOrEqual(48 * 1024 * 1024);
    handle.dispose();
  });

  it('createGameGraph does not double race beeps and plays backfire_1..3 recordings on strong overrun pops', () => {
    // 1) Race beep peak in createGameGraph matches a single EnvDsp (no double EventsDsp registration)
    const single = new SoundGraph(RATE);
    single.registerModule(new EnvDsp(RATE, single.samples));
    const full = createGameGraph(RATE);
    const frame = defaultAudioFrame();
    single.setFrame(frame);
    full.setFrame(frame);
    single.handleEvent({ type: 'race', cue: 'beep' });
    full.handleEvent({ type: 'race', cue: 'beep' });

    const renderPeak = (g: SoundGraph): number => {
      const l = new Float32Array(RATE * 0.25);
      const r = new Float32Array(l.length);
      for (let at = 0; at + 128 <= l.length; at += 128) g.render(l.subarray(at, at + 128), r.subarray(at, at + 128));
      let peak = 0;
      for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]!));
      return peak;
    };
    const singlePeak = renderPeak(single);
    const fullPeak = renderPeak(full);
    // Full graph also has quiet idle engine/surf, so peak should be close to singlePeak (nowhere near 2x).
    expect(fullPeak).toBeLessThan(singlePeak * 1.35);

    // 2) backfire_1..3 trigger on high-RPM throttle lift overrun
    const makeBackfire = (id: string, hz: number): LoadedSample => {
      const left = new Int16Array(Math.floor(RATE * 0.2));
      for (let i = 0; i < left.length; i++) {
        left[i] = Math.round(Math.sin((2 * Math.PI * hz * i) / RATE) * 30000);
      }
      return { id, sampleRate: RATE, channels: 1, left, loopStart: 0, loopEnd: 0 };
    };
    const renderLift = (withBackfireSamples: boolean): Float32Array => {
      const g = createGameGraph(RATE);
      g.setCar('gt3');
      if (withBackfireSamples) {
        g.samples.loadSample(makeBackfire('backfire_1', 1420));
        g.samples.loadSample(makeBackfire('backfire_2', 1420));
        g.samples.loadSample(makeBackfire('backfire_3', 1420));
      }
      const wot = { ...frame, engine: { ...frame.engine, rpm: 6400, load: 1, speed: 45 } };
      const lift = { ...frame, engine: { ...frame.engine, rpm: 6200, load: 0, speed: 45 } };
      g.setFrame(wot);
      const tmpL = new Float32Array(128);
      const tmpR = new Float32Array(128);
      for (let i = 0; i < 120; i++) g.render(tmpL, tmpR);
      g.setFrame(lift);
      const out = new Float32Array(RATE * 1.2);
      const outR = new Float32Array(out.length);
      for (let at = 0; at + 128 <= out.length; at += 128) g.render(out.subarray(at, at + 128), outR.subarray(at, at + 128));
      return out;
    };
    const goertzel = (x: Float32Array, hz: number): number => {
      const k = 2 * Math.cos((2 * Math.PI * hz) / RATE);
      let a = 0;
      let b = 0;
      for (let i = 0; i < x.length; i++) [a, b] = [x[i]! + k * a - b, a];
      return Math.sqrt(Math.max(0, a * a + b * b - k * a * b)) / x.length;
    };
    const bandPeak = (x: Float32Array): number => {
      let best = 0;
      for (let hz = 1300; hz <= 1560; hz += 5) best = Math.max(best, goertzel(x, hz));
      return best;
    };
    const withoutSmp = renderLift(false);
    const withSmp = renderLift(true);
    expect(bandPeak(withSmp)).toBeGreaterThan(bandPeak(withoutSmp) * 2.0);
  });
});
