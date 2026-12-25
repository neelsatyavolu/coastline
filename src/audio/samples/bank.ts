/** Main-thread lazy per-car Int16 sample bank with idle-slice loading and zero-copy worklet transfer. */

import type {
  CarId,
  LoadedSample,
  SampleManifest,
  SampleManifestEntry,
} from '../types';
import {
  ACTIVE_DECODED_BUDGET_BYTES,
  CAR_DECODED_BUDGET_BYTES,
  carEntries,
  sampleCarOf,
  parseManifest,
  SHARED_DECODED_BUDGET_BYTES,
  sharedEntries,
  validateManifest,
} from './manifest';

export interface DecodedAudioLike {
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly length: number;
  getChannelData(channel: number): Float32Array;
}

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal },
) => Promise<FetchResponseLike>;

export type DecodeAudioLike = (data: ArrayBuffer) => Promise<DecodedAudioLike>;

export type WorkletSampleMessage =
  | { readonly type: 'sample:load'; readonly sample: LoadedSample }
  | { readonly type: 'sample:unloadCar'; readonly car: CarId }
  | { readonly type: 'sample:unload'; readonly id: string };

export interface SampleMessagePort {
  postMessage(message: WorkletSampleMessage, transfer?: Transferable[]): void;
}

export interface SampleBankSink {
  loadSample(sample: LoadedSample): void;
  unloadCar(car: CarId): number | void;
  unloadSample?(id: string): number | void;
}

export type IdleScheduler = (callback: () => void) => number;
export type IdleCanceller = (handle: number) => void;

export interface SampleBankOptions {
  readonly baseUrl?: string;
  readonly initialCar?: CarId;
  readonly muted?: boolean;
  readonly allowMutedFetch?: boolean;
  readonly sink?: SampleBankSink;
  readonly port?: SampleMessagePort;
  readonly fetchImpl?: FetchLike;
  readonly decodeAudioData?: DecodeAudioLike;
  readonly scheduleIdle?: IdleScheduler;
  readonly cancelIdle?: IdleCanceller;
}

/** Clamp and quantise Float32 [-1, 1] PCM into Int16Array (96 dB SNR, 50% RAM of Float32). */
export function quantiseToInt16(src: Float32Array): Int16Array {
  const len = src.length;
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const v = src[i]!;
    if (!Number.isFinite(v)) {
      out[i] = 0;
    } else if (v <= -1) {
      out[i] = -32768;
    } else if (v >= 1) {
      out[i] = 32767;
    } else {
      out[i] = Math.round(v * 32767);
    }
  }
  return out;
}

/** Package a LoadedSample for zero-copy ArrayBuffer transfer to an AudioWorkletProcessor. */
export function toWorkletSampleTransfer(sample: LoadedSample): {
  readonly message: Extract<WorkletSampleMessage, { type: 'sample:load' }>;
  readonly transfer: Transferable[];
} {
  const transfer: Transferable[] = [sample.left.buffer];
  if (sample.right && sample.right.buffer !== sample.left.buffer) {
    transfer.push(sample.right.buffer);
  }
  return {
    message: { type: 'sample:load', sample },
    transfer,
  };
}

function defaultBaseUrl(): string {
  const envBase =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL === 'string'
      ? (import.meta as { env?: { BASE_URL?: string } }).env!.BASE_URL!
      : '/';
  const normalized = envBase.endsWith('/') ? envBase : `${envBase}/`;
  return `${normalized}assets/audio/`;
}

function defaultScheduleIdle(cb: () => void): number {
  const g = globalThis as unknown as {
    requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof g.requestIdleCallback === 'function') {
    return g.requestIdleCallback(cb, { timeout: 120 });
  }
  return Number(setTimeout(cb, 0));
}

function defaultCancelIdle(handle: number): void {
  const g = globalThis as unknown as { cancelIdleCallback?: (id: number) => void };
  if (typeof g.cancelIdleCallback === 'function') {
    g.cancelIdleCallback(handle);
  } else {
    clearTimeout(handle);
  }
}

function defaultFetch(url: string, init?: { signal?: AbortSignal }): Promise<FetchResponseLike> {
  return fetch(url, init);
}

/**
 * Lazy progressive audio sample loader & per-car eviction manager.
 * - Zero network fetches before `start()` (Drive click).
 * - When muted without `allowMutedFetch` (`?mute`), defers fetches until unmuted.
 * - Loads shared samples plus ONLY `activeCar`'s engine pack, evicting the prior car on `setCar()`.
 * - Never throws on missing/failed recordings so worklet DSP fallback stays seamless.
 */
export class SampleBank {
  private readonly baseUrl: string;
  private readonly allowMutedFetch: boolean;
  private readonly sink?: SampleBankSink;
  private readonly port?: SampleMessagePort;
  private readonly fetchImpl: FetchLike;
  private readonly decodeAudioData?: DecodeAudioLike;
  private readonly scheduleIdle: IdleScheduler;
  private readonly cancelIdle: IdleCanceller;

  private activeCar: CarId;
  private started = false;
  private muted: boolean;
  private disposed = false;

  private manifest: SampleManifest | null = null;
  private manifestPromise: Promise<SampleManifest | null> | null = null;

  private sharedLoaded = new Map<string, number>();
  private carLoaded = new Map<string, number>();
  private sharedDecodedBytes = 0;
  private carDecodedBytes = 0;

  private pendingQueue: Array<{ readonly entry: SampleManifestEntry; readonly epoch: number }> = [];
  private idleHandle: number | null = null;
  private pumping = false;
  private carEpoch = 0;
  private abortController: AbortController | null = null;
  private idleWaiters: Array<() => void> = [];

  constructor(options: SampleBankOptions = {}) {
    const rawBase = options.baseUrl ?? defaultBaseUrl();
    this.baseUrl = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
    this.activeCar = sampleCarOf(options.initialCar ?? 'gt3');
    this.muted = options.muted ?? false;
    this.allowMutedFetch = options.allowMutedFetch ?? false;
    this.sink = options.sink;
    this.port = options.port;
    this.fetchImpl = options.fetchImpl ?? defaultFetch;
    this.decodeAudioData = options.decodeAudioData;
    this.scheduleIdle = options.scheduleIdle ?? defaultScheduleIdle;
    this.cancelIdle = options.cancelIdle ?? defaultCancelIdle;
  }

  getActiveCar(): CarId {
    return this.activeCar;
  }

  isStarted(): boolean {
    return this.started;
  }

  getSharedDecodedBytes(): number {
    return this.sharedDecodedBytes;
  }

  getCarDecodedBytes(): number {
    return this.carDecodedBytes;
  }

  getTotalDecodedBytes(): number {
    return this.sharedDecodedBytes + this.carDecodedBytes;
  }

  getLoadedIds(): ReadonlySet<string> {
    const out = new Set<string>();
    for (const id of this.sharedLoaded.keys()) out.add(id);
    for (const id of this.carLoaded.keys()) out.add(id);
    return out;
  }

  private canFetch(): boolean {
    if (this.disposed || !this.started) return false;
    return !this.muted || this.allowMutedFetch;
  }

  /** Begin loading manifest + shared bank + activeCar engine pack (call after Drive click). */
  start(car?: CarId): void {
    if (this.disposed) return;
    if (car && sampleCarOf(car) !== this.activeCar) {
      this.setCar(car);
    }
    this.started = true;
    if (this.canFetch()) {
      void this.ensureLoaded();
    }
  }

  /** Update mute state. Muting halts pending fetches immediately; unmuting resumes deferred loads. */
  setMuted(muted: boolean): void {
    if (this.disposed) return;
    this.muted = muted;
    if (!this.canFetch()) {
      if (this.idleHandle !== null) {
        this.cancelIdle(this.idleHandle);
        this.idleHandle = null;
      }
      this.resolveIdleWaiters();
      return;
    }
    this.ensureLoaded();
  }

  /** Switch active car: evicts previous car's engine samples before loading `nextCar`. */
  setCar(car: CarId): void {
    const nextCar = sampleCarOf(car);
    if (this.disposed || nextCar === this.activeCar) return;
    const prevCar = this.activeCar;
    this.activeCar = nextCar;
    this.carEpoch++;

    // Remove queued entries belonging to the previous car
    this.pendingQueue = this.pendingQueue.filter((item) => item.entry.car === undefined);

    // Evict previous car's engine samples on both main thread and worklet
    if (this.carLoaded.size > 0 || this.started) {
      this.evictCar(prevCar);
    }

    if (this.canFetch()) {
      void this.ensureLoaded();
    }
  }

  /** Resolves once all currently scheduled manifest/sample loads have completed. */
  waitUntilIdle(): Promise<void> {
    if (!this.isBusy()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.carEpoch++;
    if (this.idleHandle !== null) {
      this.cancelIdle(this.idleHandle);
      this.idleHandle = null;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.pendingQueue = [];
    this.sharedLoaded.clear();
    this.carLoaded.clear();
    this.sharedDecodedBytes = 0;
    this.carDecodedBytes = 0;
    this.resolveIdleWaiters();
  }

  private isBusy(): boolean {
    if (!this.canFetch()) return false;
    return (
      this.manifestPromise !== null ||
      this.pumping ||
      this.pendingQueue.length > 0 ||
      this.idleHandle !== null
    );
  }

  private resolveIdleWaiters(): void {
    if (this.isBusy()) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (let i = 0; i < waiters.length; i++) {
      waiters[i]!();
    }
  }

  private evictCar(car: CarId): void {
    this.carLoaded.clear();
    this.carDecodedBytes = 0;
    if (this.sink) {
      this.sink.unloadCar(car);
    }
    if (this.port) {
      this.port.postMessage({ type: 'sample:unloadCar', car });
    }
  }

  private enqueueFromManifest(manifest: SampleManifest): void {
    if (!this.canFetch()) {
      this.resolveIdleWaiters();
      return;
    }

    const epoch = this.carEpoch;
    const queuedIds = new Set(this.pendingQueue.map((q) => q.entry.id));

    for (const entry of sharedEntries(manifest)) {
      if (!this.sharedLoaded.has(entry.id) && !queuedIds.has(entry.id)) {
        this.pendingQueue.push({ entry, epoch: -1 });
        queuedIds.add(entry.id);
      }
    }

    for (const entry of carEntries(manifest, this.activeCar)) {
      if (!this.carLoaded.has(entry.id) && !queuedIds.has(entry.id)) {
        // The cruiser starts with its siren already sounding.
        if (entry.car === 'patrol' && !entry.rpm) this.pendingQueue.unshift({ entry, epoch });
        else this.pendingQueue.push({ entry, epoch });
        queuedIds.add(entry.id);
      }
    }

    if (this.pendingQueue.length > 0) {
      this.schedulePump();
    } else {
      this.resolveIdleWaiters();
    }
  }

  private ensureLoaded(): void {
    if (!this.canFetch()) return;
    if (this.manifest) {
      this.enqueueFromManifest(this.manifest);
      return;
    }
    void this.loadManifest().then((manifest) => {
      if (!manifest || !this.canFetch()) {
        this.resolveIdleWaiters();
        return;
      }
      this.enqueueFromManifest(manifest);
    });
  }

  private async loadManifest(): Promise<SampleManifest | null> {
    if (this.manifest) return this.manifest;
    if (this.manifestPromise) return this.manifestPromise;

    const url = `${this.baseUrl}manifest.json`;
    const controller = new AbortController();
    this.abortController = controller;

    const promise = (async (): Promise<SampleManifest | null> => {
      try {
        const res = await this.fetchImpl(url, { signal: controller.signal });
        if (!res.ok) return null;
        const json = await res.json();
        const parsed = parseManifest(json);
        const validation = validateManifest(parsed);
        if (!validation.ok) return null;
        if (!this.disposed) this.manifest = parsed;
        return parsed;
      } catch {
        // Manifest missing or network unavailable -> clean synthesis fallback
        return null;
      } finally {
        this.manifestPromise = null;
      }
    })();

    this.manifestPromise = promise;
    return promise;
  }

  private schedulePump(): void {
    if (this.disposed || this.pumping || this.idleHandle !== null) return;
    this.idleHandle = this.scheduleIdle(() => {
      this.idleHandle = null;
      void this.pumpOne();
    });
  }

  private async pumpOne(): Promise<void> {
    if (this.disposed || this.pumping || !this.canFetch()) {
      this.resolveIdleWaiters();
      return;
    }
    const next = this.pendingQueue.shift();
    if (!next) {
      this.resolveIdleWaiters();
      return;
    }

    // Drop stale car-specific entries if car changed while queued
    if (next.entry.car !== undefined && next.epoch !== this.carEpoch) {
      this.continueOrFinish();
      return;
    }

    this.pumping = true;
    try {
      await this.fetchDecodeAndTransfer(next.entry, next.epoch);
    } catch {
      // Any fetch/decode failure gracefully falls back to DSP synthesis
    } finally {
      this.pumping = false;
      this.continueOrFinish();
    }
  }

  private continueOrFinish(): void {
    if (!this.disposed && this.pendingQueue.length > 0 && this.canFetch()) {
      this.schedulePump();
    } else {
      this.resolveIdleWaiters();
    }
  }

  private async fetchDecodeAndTransfer(
    entry: SampleManifestEntry,
    epoch: number,
  ): Promise<void> {
    if (!this.decodeAudioData) return;
    const isCar = entry.car !== undefined;
    if (isCar && (entry.car !== this.activeCar || epoch !== this.carEpoch)) return;
    if (!isCar && this.sharedLoaded.has(entry.id)) return;
    if (isCar && this.carLoaded.has(entry.id)) return;

    const relPath = entry.path.replace(/^\/+/, '');
    const url = `${this.baseUrl}${relPath}`;
    const res = await this.fetchImpl(url, { signal: this.abortController?.signal });
    if (!res.ok) return;

    const rawBytes = await res.arrayBuffer();
    if (this.disposed) return;
    if (isCar && (entry.car !== this.activeCar || epoch !== this.carEpoch)) return;

    const decoded = await this.decodeAudioData(rawBytes);
    if (this.disposed) return;
    if (isCar && (entry.car !== this.activeCar || epoch !== this.carEpoch)) return;

    const left = quantiseToInt16(decoded.getChannelData(0));
    const right =
      decoded.numberOfChannels >= 2 && entry.channels === 2
        ? quantiseToInt16(decoded.getChannelData(1))
        : undefined;

    const byteLength = left.byteLength + (right ? right.byteLength : 0);

    // Enforce hard decoded Int16 PCM RAM ceilings
    if (!isCar && this.sharedDecodedBytes + byteLength > SHARED_DECODED_BUDGET_BYTES) return;
    if (isCar && this.carDecodedBytes + byteLength > CAR_DECODED_BUDGET_BYTES) return;
    if (this.getTotalDecodedBytes() + byteLength > ACTIVE_DECODED_BUDGET_BYTES) return;

    // Rescale loop points & crossfade when AudioContext decodes to a different sample rate (e.g. 44.1 kHz)
    const rateScale = entry.sampleRate > 0 ? decoded.sampleRate / entry.sampleRate : 1;
    const maxIdx = Math.max(0, left.length - 1);
    const loopStart = Math.max(0, Math.min(Math.round(entry.loopStart * rateScale), maxIdx));
    const loopEnd =
      entry.loopEnd > entry.loopStart
        ? Math.max(Math.min(loopStart + 1, maxIdx), Math.min(Math.round(entry.loopEnd * rateScale), maxIdx))
        : 0;
    const crossfadeSamples =
      entry.crossfadeSamples !== undefined
        ? Math.max(0, Math.round(entry.crossfadeSamples * rateScale))
        : undefined;

    const sample: LoadedSample = {
      id: entry.id,
      sampleRate: decoded.sampleRate,
      channels: right ? 2 : 1,
      left,
      ...(right ? { right } : {}),
      loopStart,
      loopEnd,
      ...(crossfadeSamples !== undefined ? { crossfadeSamples } : {}),
      ...(entry.car !== undefined ? { car: entry.car } : {}),
      ...(entry.rpm !== undefined ? { rpm: entry.rpm } : {}),
      ...(entry.load !== undefined ? { load: entry.load } : {}),
    };

    if (isCar) {
      this.carLoaded.set(entry.id, byteLength);
      this.carDecodedBytes += byteLength;
    } else {
      this.sharedLoaded.set(entry.id, byteLength);
      this.sharedDecodedBytes += byteLength;
    }

    if (this.sink) {
      this.sink.loadSample(sample);
    }
    if (this.port) {
      // Clone buffers when sink is also set so zero-copy transfer does not detach sink's arrays
      const portSample: LoadedSample = this.sink
        ? {
            ...sample,
            left: new Int16Array(sample.left),
            ...(sample.right ? { right: new Int16Array(sample.right) } : {}),
          }
        : sample;
      const { message, transfer } = toWorkletSampleTransfer(portSample);
      this.port.postMessage(message, transfer);
    }
  }
}
