import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  goertzel,
  measureLoopSeamDbfs,
  OfflineRenderer,
  peak,
} from '../src/audio/offline';
import {
  ACTIVE_DECODED_BUDGET_BYTES,
  APPROVED_LICENCES,
  AUDIO_DISK_BUDGET_BYTES,
  AUDIO_SINGLE_FILE_MAX_BYTES,
  CAR_DECODED_BUDGET_BYTES,
  carEntries,
  isApprovedLicence,
  isApprovedSourceUrl,
  LOOP_SEAM_MAX_DBFS,
  parseManifest,
  SHARED_DECODED_BUDGET_BYTES,
  sharedEntries,
  validateManifest,
} from '../src/audio/samples/manifest';
import { quantiseToInt16, SampleBank, type DecodedAudioLike } from '../src/audio/samples/bank';
import { SamplePlayer } from '../src/audio/samples/player';
import {
  defaultAudioFrame,
  type CarId,
  type LoadedSample,
  type SampleManifest,
} from '../src/audio/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'public/assets/audio');
const MANIFEST_PATH = path.join(AUDIO_DIR, 'manifest.json');

const CAR_CYLINDERS: Partial<Record<CarId, number>> = {
  gt3: 8,
  vanquish: 12,
  emira: 6,
  p1: 8,
  '765lt': 8,
  w1: 8,
  one1: 8,
  jesko: 8,
  czinger: 8,
  laferrari: 12,
  gt3rs: 6,
  f296: 6,
  rb19: 6,
  m4gt3: 6,
  '720s': 8,
  revuelto: 12,
  patrol: 8,
};

interface DecodedPcm {
  readonly left: Int16Array;
  readonly right?: Int16Array;
  readonly sampleRate: number;
  readonly channels: 1 | 2;
}

/** Decode an .m4a file to Int16 PCM using ffmpeg (Review note 2). */
function decodeM4aWithFfmpeg(filePath: string, sampleRate: number, channels: 1 | 2): DecodedPcm {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-i', filePath, '-f', 's16le', '-acodec', 'pcm_s16le',
      '-ar', String(sampleRate), '-ac', String(channels), 'pipe:1',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const sampleCount = Math.floor(raw.byteLength / (2 * channels));
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (channels === 1) {
    const left = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) left[i] = view.getInt16(i * 2, true);
    return { left, sampleRate, channels };
  }
  const left = new Int16Array(sampleCount);
  const right = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    left[i] = view.getInt16(i * 4, true);
    right[i] = view.getInt16(i * 4 + 2, true);
  }
  return { left, right, sampleRate, channels };
}

/** Peak normalized autocorrelation over lags corresponding to 30..600 Hz (measures tonality). */
function maxAutocorrPeriodicity(samples: Float32Array, sr: number): number {
  const n = Math.min(samples.length, Math.round(sr * 0.5));
  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i]!;
  mean /= Math.max(1, n);
  const minLag = Math.max(2, Math.floor(sr / 600));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sr / 30));
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < n - lag; i += 2) {
      const a = samples[i]! - mean;
      const b = samples[i + lag]! - mean;
      s += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const r = s / Math.sqrt(Math.max(e1 * e2, 1e-18));
    if (r > best) best = r;
  }
  return best;
}

/** Ratio of peak spectral magnitude to median across 30..400 Hz (strong tonality check). */
function spectralPeakToMedian(samples: Float32Array, sr: number): number {
  const dec = Math.max(1, Math.round(sr / 12_000));
  const srD = sr / dec;
  const n = Math.min(Math.floor(samples.length / dec), 12_000);
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = samples[i * dec]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  const mags: number[] = [];
  let maxM = 0;
  for (let f = 30; f <= 400; f += 1) {
    const m = goertzel(w, f, srD);
    mags.push(m);
    if (m > maxM) maxM = m;
  }
  mags.sort((a, b) => a - b);
  return maxM / Math.max(mags[Math.floor(mags.length / 2)] ?? 1e-12, 1e-12);
}

/** Measure dominant spectral peak around `expectedHz` across 0.4 s windows (0.2 s hop). */
function measureEnginePitchSteadiness(
  pcm: Int16Array,
  loopStart: number,
  loopEnd: number,
  sr: number,
  expectedHz: number,
): { medianHz: number; maxDevFrac: number } {
  // Decimate 4x (12 kHz) for fast accurate Goertzel pitch tracking
  const dec = 4;
  const srD = sr / dec;
  const len = Math.floor((loopEnd - loopStart) / dec);
  const x = new Float32Array(len);
  for (let i = 0; i < len; i++) x[i] = pcm[loopStart + i * dec]! / 32768;

  const win = Math.min(len, Math.round(0.4 * srD));
  const hop = Math.max(1, Math.round(0.2 * srD));
  const lo = Math.max(25, expectedHz * 0.85);
  const hi = Math.min(600, expectedHz * 1.15);
  const segW = new Float32Array(win);
  const tracked: number[] = [];

  for (let pos = 0; pos + win <= len; pos += hop) {
    for (let i = 0; i < win; i++) {
      segW[i] = x[pos + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win));
    }
    let bestF = expectedHz;
    let bestMag = -1;
    for (let f = lo; f <= hi; f += 0.25) {
      const m = goertzel(segW, f, srD);
      if (m > bestMag) {
        bestMag = m;
        bestF = f;
      }
    }
    tracked.push(bestF);
  }
  const sorted = [...tracked].sort((a, b) => a - b);
  const medianHz = sorted[Math.floor(sorted.length / 2)] ?? expectedHz;
  let maxDevFrac = 0;
  for (const f of tracked) {
    const d = Math.abs(f - medianHz) / Math.max(1e-6, medianHz);
    if (d > maxDevFrac) maxDevFrac = d;
  }
  return { medianHz, maxDevFrac };
}

function makeFakeDecoded(
  frames: number,
  channels: 1 | 2 = 1,
  sampleRate = 48_000,
  freqHz = 220,
): DecodedAudioLike {
  const left = new Float32Array(frames);
  const right = channels === 2 ? new Float32Array(frames) : undefined;
  for (let i = 0; i < frames; i++) {
    const v = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.4;
    left[i] = v;
    if (right) right[i] = v * 0.9;
  }
  return {
    sampleRate,
    numberOfChannels: channels,
    length: frames,
    getChannelData(ch: number): Float32Array {
      return ch === 1 && right ? right : left;
    },
  };
}

describe('approved audio sample manifest & shipped assets', () => {
  it('ships a valid manifest with approved sources, CC BY attribution fields, no flagged URLs, and matching sha256', () => {
    expect(existsSync(MANIFEST_PATH)).toBe(true);
    const raw = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as unknown;
    const manifest = parseManifest(raw);
    const result = validateManifest(manifest);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(manifest.entries.length).toBeGreaterThan(0);

    const blockedSubstrings = [
      'Ocean_Waves_on_a_Tropical_Beach',
      'solo-seagull-sound-effects',
      'Ford_Sierra_RS_Cosworth',
    ];

    let sumBytes = 0;
    for (const entry of manifest.entries) {
      expect(entry.author.trim().length).toBeGreaterThan(0);
      expect(isApprovedSourceUrl(entry.sourceUrl)).toBe(true);
      for (const bad of blockedSubstrings) {
        expect(entry.sourceUrl).not.toContain(bad);
      }
      expect(isApprovedLicence(entry.licence)).toBe(true);
      expect(APPROVED_LICENCES.has(entry.licence)).toBe(true);
      expect(entry.licenceUrl).toMatch(/^https:\/\//);
      expect(entry.changes.trim().length).toBeGreaterThan(0);
      expect(entry.sha256).toMatch(/^[a-f0-9]{64}$/);

      const relPath = entry.path.replace(/^\/+/, '');
      const fullPath = path.join(AUDIO_DIR, relPath);
      expect(existsSync(fullPath)).toBe(true);

      const stat = statSync(fullPath);
      expect(stat.size).toBe(entry.bytes);
      expect(stat.size).toBeGreaterThan(0);
      expect(stat.size).toBeLessThan(AUDIO_SINGLE_FILE_MAX_BYTES);

      const digest = createHash('sha256').update(readFileSync(fullPath)).digest('hex');
      expect(digest).toBe(entry.sha256);
      sumBytes += stat.size;
    }

    expect(sumBytes).toBe(manifest.totalBytes);
    expect(sumBytes).toBeLessThanOrEqual(AUDIO_DISK_BUDGET_BYTES);
  });

  it('meets disk (<= 30 MB, < 25 MiB/file) and decoded Int16 PCM (<= 32 MB shared, <= 16 MB car, <= 48 MB active) budgets', () => {
    const manifest = parseManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
    const validation = validateManifest(manifest);
    expect(validation.ok).toBe(true);
    expect(validation.stats.totalCompressedBytes).toBeLessThanOrEqual(AUDIO_DISK_BUDGET_BYTES);
    expect(validation.stats.maxSingleFileBytes).toBeLessThan(AUDIO_SINGLE_FILE_MAX_BYTES);
    expect(validation.stats.sharedDecodedBytes).toBeLessThanOrEqual(SHARED_DECODED_BUDGET_BYTES);
    for (const bytes of Object.values(validation.stats.carDecodedBytes)) {
      expect(bytes).toBeLessThanOrEqual(CAR_DECODED_BUDGET_BYTES);
    }
    expect(validation.stats.maxActiveDecodedBytes).toBeLessThanOrEqual(ACTIVE_DECODED_BUDGET_BYTES);
  });

  it('decodes every .m4a with exact decodedBytes, verifies signal-relative loop seams <= -50 dBFS, and enforces engine pitch steadiness (±1.5%) & RPM labels', () => {
    const manifest = parseManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
    let actualSharedDecoded = 0;
    const actualCarDecoded = new Map<CarId, number>();
    let loopCount = 0;
    let engineLoopCount = 0;

    for (const entry of manifest.entries) {
      const fullPath = path.join(AUDIO_DIR, entry.path.replace(/^\/+/, ''));
      const pcm = decodeM4aWithFfmpeg(fullPath, entry.sampleRate, entry.channels);
      expect(pcm.left.length).toBeGreaterThan(0);

      const pcmBytes = pcm.left.byteLength + (pcm.right ? pcm.right.byteLength : 0);
      // Exact decodedBytes match (no slack)
      expect(pcmBytes, `exact decodedBytes for ${entry.id}`).toBe(entry.decodedBytes);

      if (entry.car) {
        actualCarDecoded.set(entry.car, (actualCarDecoded.get(entry.car) ?? 0) + pcmBytes);
      } else {
        actualSharedDecoded += pcmBytes;
      }

      if (entry.loopEnd > entry.loopStart) {
        loopCount++;
        expect(entry.loopEnd).toBeLessThan(pcm.left.length);

        const seamL = measureLoopSeamDbfs(pcm.left, entry.loopStart, entry.loopEnd);
        expect(seamL, `raw seamL for ${entry.id}`).toBeLessThanOrEqual(LOOP_SEAM_MAX_DBFS);
        if (pcm.right) {
          const seamR = measureLoopSeamDbfs(pcm.right, entry.loopStart, entry.loopEnd);
          expect(seamR, `raw seamR for ${entry.id}`).toBeLessThanOrEqual(LOOP_SEAM_MAX_DBFS);
        }

        // Render > 2 full loop cycles through SamplePlayer and verify rendered loop seam <= -50 dBFS
        const player = new SamplePlayer(48_000);
        player.loadSample({
          id: entry.id,
          sampleRate: entry.sampleRate,
          channels: entry.channels,
          left: pcm.left,
          right: pcm.right,
          loopStart: entry.loopStart,
          loopEnd: entry.loopEnd,
          crossfadeSamples: entry.crossfadeSamples,
          car: entry.car,
          rpm: entry.rpm,
          load: entry.load,
        });
        const voice = player.play(entry.id, { bus: 'ambience', gain: 1, rate: 1, loop: true });
        expect(voice).toBeGreaterThanOrEqual(0);
        const period48k = Math.round(((entry.loopEnd - entry.loopStart) / entry.sampleRate) * 48_000);
        const start48k = Math.round((entry.loopStart / entry.sampleRate) * 48_000);
        const renderLen = start48k + period48k * 2 + 2048;
        const outL = new Float32Array(renderLen);
        const outR = new Float32Array(renderLen);
        for (let at = 0; at < renderLen; at += 128) {
          const end = Math.min(at + 128, renderLen);
          player.renderVoiceTo(voice, outL.subarray(at, end), outR.subarray(at, end));
        }
        expect(outL.every((v) => Number.isFinite(v))).toBe(true);
        expect(outR.every((v) => Number.isFinite(v))).toBe(true);

        // Second cycle wraps from [start48k + period48k .. start48k + 2*period48k)
        const renderedSeamL = measureLoopSeamDbfs(
          outL,
          start48k + period48k,
          start48k + period48k * 2,
        );
        expect(renderedSeamL, `rendered seamL for ${entry.id}`).toBeLessThanOrEqual(
          LOOP_SEAM_MAX_DBFS,
        );
        if (pcm.right) {
          const renderedSeamR = measureLoopSeamDbfs(
            outR,
            start48k + period48k,
            start48k + period48k * 2,
          );
          expect(renderedSeamR, `rendered seamR for ${entry.id}`).toBeLessThanOrEqual(
            LOOP_SEAM_MAX_DBFS,
          );
        }

        // Engine loops: verify periodicity (rejects noise), pitch steadiness <= ±1.5%, and honest RPM label
        if (entry.car && entry.rpm) {
          engineLoopCount++;
          const cyl = CAR_CYLINDERS[entry.car];
          expect(cyl, `cylinder count for ${entry.car}`).toBeDefined();
          const expectedHz = (entry.rpm / 60) * (cyl! / 2);
          const { medianHz, maxDevFrac } = measureEnginePitchSteadiness(
            pcm.left,
            entry.loopStart,
            entry.loopEnd,
            entry.sampleRate,
            expectedHz,
          );
          expect(maxDevFrac, `${entry.id} pitch steadiness`).toBeLessThanOrEqual(0.015);
          expect(
            Math.abs(medianHz - expectedHz) / expectedHz,
            `${entry.id} rpm label (${entry.rpm} -> ${expectedHz.toFixed(1)} Hz vs measured ${medianHz.toFixed(1)} Hz)`,
          ).toBeLessThanOrEqual(0.05);

          const tonalSlice = Float32Array.from(
            pcm.left.subarray(entry.loopStart, Math.min(entry.loopEnd, entry.loopStart + 48_000)),
            (v) => v / 32768,
          );
          expect(maxAutocorrPeriodicity(tonalSlice, entry.sampleRate), `${entry.id} periodicity`).toBeGreaterThanOrEqual(0.25);
          expect(spectralPeakToMedian(tonalSlice, entry.sampleRate), `${entry.id} spectral tonality`).toBeGreaterThanOrEqual(10);
        }
      }
    }

    expect(loopCount).toBeGreaterThan(0);
    expect(engineLoopCount).toBeGreaterThan(0);
    expect(actualSharedDecoded).toBeLessThanOrEqual(SHARED_DECODED_BUDGET_BYTES);
    let maxCar = 0;
    for (const bytes of actualCarDecoded.values()) {
      expect(bytes).toBeLessThanOrEqual(CAR_DECODED_BUDGET_BYTES);
      if (bytes > maxCar) maxCar = bytes;
    }
    expect(actualSharedDecoded + maxCar).toBeLessThanOrEqual(ACTIVE_DECODED_BUDGET_BYTES);
  }, 60_000);

  it('negative seam & tonality checks: catches broken loops and noise substituted for a tonal loop', () => {
    // 1. Broken non-periodic loop fails measureLoopSeamDbfs (both 220 Hz > -50 and 1 kHz > -25)
    const broken = new Float32Array(9600);
    for (let i = 0; i < broken.length; i++) {
      broken[i] = Math.sin((2 * Math.PI * 1000 * i) / 48_000) * 0.5 * (i >= 4800 ? -1 : 1);
    }
    expect(measureLoopSeamDbfs(broken, 480, 9120)).toBeGreaterThan(-25);

    // 2. White noise substituted for a tonal loop fails both periodicity (< 0.10 vs >= 0.25)
    //    and spectral peak-to-median (< 6 vs >= 10)
    let seed = 42;
    const noise = Float32Array.from({ length: 24_000 }, () => {
      seed = (seed * 48271) % 2147483647;
      return (seed / 1073741823.5 - 1) * 0.4;
    });
    expect(maxAutocorrPeriodicity(noise, 48_000)).toBeLessThan(0.10);
    expect(spectralPeakToMedian(noise, 48_000)).toBeLessThan(6);
  });
});

describe('manifest URL, licence & CC BY attribution validation', () => {
  it('accepts only approved domains, approved licences, and valid CC BY licenceUrl + changes', () => {
    expect(isApprovedSourceUrl('https://commons.wikimedia.org/wiki/File:Test.ogg')).toBe(true);
    expect(isApprovedSourceUrl('https://opengameart.org/content/test-sfx')).toBe(true);
    expect(isApprovedSourceUrl('https://sonniss.com/gameaudiogdc')).toBe(true);
    expect(isApprovedSourceUrl('https://freesound.org/people/a/sounds/1/')).toBe(true);
    expect(isApprovedSourceUrl('https://polyhaven.com/a/test')).toBe(true);
    expect(isApprovedSourceUrl('https://ambientcg.com/view?id=test')).toBe(true);

    expect(isApprovedSourceUrl('https://example.com/sound.wav')).toBe(false);
    expect(isApprovedSourceUrl('http://commons.wikimedia.org/wiki/File:Test.ogg')).toBe(false);
    expect(isApprovedSourceUrl('https://fake-freesound.org/sound.wav')).toBe(false);
    expect(isApprovedSourceUrl('not-a-url')).toBe(false);

    expect(isApprovedLicence('CC0')).toBe(true);
    expect(isApprovedLicence('CC-BY-3.0')).toBe(true);
    expect(isApprovedLicence('CC-BY-4.0')).toBe(true);
    expect(isApprovedLicence('PD')).toBe(true);
    expect(isApprovedLicence('Sonniss-GDC')).toBe(true);
    expect(isApprovedLicence('CC-BY-NC-4.0')).toBe(false);
    expect(isApprovedLicence('All-Rights-Reserved')).toBe(false);
  });
});

describe('SampleBank lazy loading, 44.1/48 kHz rescaling, mute, dual sink+port, validation & eviction', () => {
  const cc0Url = 'https://creativecommons.org/publicdomain/zero/1.0/';
  const syntheticManifest: SampleManifest = {
    version: 1,
    totalBytes: 5000,
    entries: [
      {
        id: 'surf_bed',
        path: 'surf_bed.m4a',
        sampleRate: 48_000,
        channels: 2,
        bytes: 1000,
        decodedBytes: 48_000 * 4,
        sha256: 'a'.repeat(64),
        author: 'Test Author',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Surf.ogg',
        licence: 'CC0',
        licenceUrl: cc0Url,
        changes: 'Trimmed, normalised, looped, re-encoded to 48 kHz AAC-LC',
        loopStart: 2400,
        loopEnd: 45_600,
        crossfadeSamples: 1920,
      },
      {
        id: 'gt3_on_1',
        path: 'cars/gt3_on_1.m4a',
        sampleRate: 48_000,
        channels: 1,
        bytes: 1000,
        decodedBytes: 4096 * 2,
        sha256: 'b'.repeat(64),
        author: 'Test Author',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Gt3_on_1.ogg',
        licence: 'CC0',
        licenceUrl: cc0Url,
        changes: 'Trimmed, normalised, looped, re-encoded to 48 kHz AAC-LC',
        loopStart: 480,
        loopEnd: 3600,
        crossfadeSamples: 480,
        car: 'gt3',
        rpm: 2010,
        load: 'on',
      },
      {
        id: 'gt3_off_1',
        path: 'cars/gt3_off_1.m4a',
        sampleRate: 48_000,
        channels: 1,
        bytes: 1000,
        decodedBytes: 4096 * 2,
        sha256: 'c'.repeat(64),
        author: 'Test Author',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Gt3_off_1.ogg',
        licence: 'CC0',
        licenceUrl: cc0Url,
        changes: 'Trimmed, normalised, looped, re-encoded to 48 kHz AAC-LC',
        loopStart: 480,
        loopEnd: 3600,
        crossfadeSamples: 480,
        car: 'gt3',
        rpm: 2010,
        load: 'off',
      },
      {
        id: 'p1_on_1',
        path: 'cars/p1_on_1.m4a',
        sampleRate: 48_000,
        channels: 1,
        bytes: 1000,
        decodedBytes: 4096 * 2,
        sha256: 'd'.repeat(64),
        author: 'Test Author',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:P1_on_1.ogg',
        licence: 'CC0',
        licenceUrl: cc0Url,
        changes: 'Trimmed, normalised, looped, re-encoded to 48 kHz AAC-LC',
        loopStart: 480,
        loopEnd: 3600,
        crossfadeSamples: 480,
        car: 'p1',
        rpm: 3000,
        load: 'on',
      },
      {
        id: 'vanquish_on_1',
        path: 'cars/vanquish_on_1.m4a',
        sampleRate: 48_000,
        channels: 1,
        bytes: 1000,
        decodedBytes: 4096 * 2,
        sha256: 'e'.repeat(64),
        author: 'Test Author',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Vanquish_on_1.ogg',
        licence: 'CC0',
        licenceUrl: cc0Url,
        changes: 'Trimmed, normalised, looped, re-encoded to 48 kHz AAC-LC',
        loopStart: 480,
        loopEnd: 3600,
        crossfadeSamples: 480,
        car: 'vanquish',
        rpm: 1340,
        load: 'on',
      },
    ],
  };

  it('quantises Float32 PCM safely into Int16Array', () => {
    const src = new Float32Array([-1.5, -1, -0.5, 0, 0.5, 1, 1.5, Number.NaN]);
    const q = quantiseToInt16(src);
    expect(q[0]).toBe(-32768);
    expect(q[1]).toBe(-32768);
    expect(q[3]).toBe(0);
    expect(q[5]).toBe(32767);
    expect(q[6]).toBe(32767);
    expect(q[7]).toBe(0);
  });

  it('rescales loopStart, loopEnd, and crossfadeSamples accurately at both 44.1 kHz and 48 kHz', async () => {
    for (const ctxRate of [44_100, 48_000]) {
      const player = new SamplePlayer(ctxRate);
      const bank = new SampleBank({
        baseUrl: '/assets/audio/',
        initialCar: 'jesko',
        sink: player,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => syntheticManifest,
          arrayBuffer: async () => new ArrayBuffer(16),
        }),
        decodeAudioData: async () => makeFakeDecoded(ctxRate, 2, ctxRate, 200),
        scheduleIdle: (cb) => { queueMicrotask(cb); return 0; },
      });

      bank.start();
      await bank.waitUntilIdle();
      const s = player.getSample('surf_bed')!;
      expect(s).toBeDefined();
      const ratio = ctxRate / 48_000;
      expect(s.sampleRate).toBe(ctxRate);
      expect(s.loopStart).toBe(Math.round(2400 * ratio));
      expect(s.loopEnd).toBe(Math.round(45_600 * ratio));
      expect(s.crossfadeSamples).toBe(Math.round(1920 * ratio));
      expect(s.loopEnd).toBeLessThan(s.left.length);

      // Verify SamplePlayer renders smoothly across the loop wrap at ctxRate
      const h = player.play('surf_bed', { bus: 'ambience', gain: 1, rate: 1, loop: true });
      const outL = new Float32Array(ctxRate * 2);
      const outR = new Float32Array(ctxRate * 2);
      for (let at = 0; at < outL.length; at += 128) {
        const end = Math.min(at + 128, outL.length);
        player.renderVoiceTo(h, outL.subarray(at, end), outR.subarray(at, end));
      }
      expect(outL.every((v) => Number.isFinite(v))).toBe(true);
      bank.dispose();
    }
  });

  it('stops fetching immediately on setMuted(true) and resolves waitUntilIdle() while muted with queued items', async () => {
    const fetchedUrls: string[] = [];
    const idleCallbacks: Array<() => void> = [];
    const player = new SamplePlayer(48_000);

    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'gt3',
      sink: player,
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return {
          ok: true,
          status: 200,
          json: async () => syntheticManifest,
          arrayBuffer: async () => new ArrayBuffer(16),
        };
      },
      decodeAudioData: async () => makeFakeDecoded(4096, 1, 48_000),
      scheduleIdle: (cb) => {
        idleCallbacks.push(cb);
        return idleCallbacks.length;
      },
      cancelIdle: () => {},
    });

    bank.start();
    // Wait for manifest fetch to finish and enqueue 3 items (surf_bed, gt3_on_1, gt3_off_1)
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(fetchedUrls).toEqual(['/assets/audio/manifest.json']);
    expect(idleCallbacks.length).toBeGreaterThan(0);

    // Mute BEFORE the scheduled idle slice fires: zero further fetches may happen!
    bank.setMuted(true);
    while (idleCallbacks.length > 0) idleCallbacks.shift()!();
    await Promise.resolve();
    expect(fetchedUrls).toEqual(['/assets/audio/manifest.json']);

    // waitUntilIdle() MUST resolve while muted even with queued items still pending
    await expect(bank.waitUntilIdle()).resolves.toBeUndefined();

    // Unmuting resumes and finishes the queued items
    bank.setMuted(false);
    while (idleCallbacks.length > 0) {
      idleCallbacks.shift()!();
      for (let t = 0; t < 8; t++) await Promise.resolve();
    }
    await bank.waitUntilIdle();
    expect(player.hasSample('surf_bed')).toBe(true);
    expect(player.hasSample('gt3_on_1')).toBe(true);
    bank.dispose();
  });

  it('does not detach sink buffers when both sink and port are set, and rejects invalid manifests at runtime', async () => {
    const player = new SamplePlayer(48_000);
    const transfers: Transferable[][] = [];
    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'jesko',
      sink: player,
      port: {
        postMessage(_msg, transfer) {
          if (transfer) transfers.push(transfer);
        },
      },
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => syntheticManifest,
        arrayBuffer: async () => new ArrayBuffer(16),
      }),
      decodeAudioData: async () => makeFakeDecoded(4096, 2, 48_000),
      scheduleIdle: (cb) => { queueMicrotask(cb); return 0; },
    });

    bank.start();
    await bank.waitUntilIdle();
    const sinkSample = player.getSample('surf_bed')!;
    expect(sinkSample).toBeDefined();
    expect(transfers.length).toBe(1);
    // Transferred ArrayBuffers MUST be distinct copies from sinkSample's backing ArrayBuffers
    expect(transfers[0]).not.toContain(sinkSample.left.buffer);
    expect(transfers[0]).not.toContain(sinkSample.right!.buffer);
    bank.dispose();

    // Runtime validateManifest rejection: unapproved sourceUrl must be rejected cleanly (zero sample fetches)
    const badFetches: string[] = [];
    const badManifest: SampleManifest = {
      ...syntheticManifest,
      entries: [
        {
          ...syntheticManifest.entries[0]!,
          sourceUrl: 'https://evil.example.com/bad.wav',
        },
      ],
      totalBytes: 1000,
    };
    const badBank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'gt3',
      sink: new SamplePlayer(48_000),
      fetchImpl: async (url) => {
        badFetches.push(url);
        return { ok: true, status: 200, json: async () => badManifest, arrayBuffer: async () => new ArrayBuffer(16) };
      },
      decodeAudioData: async () => makeFakeDecoded(4096, 1, 48_000),
      scheduleIdle: (cb) => { queueMicrotask(cb); return 0; },
    });
    badBank.start();
    await badBank.waitUntilIdle();
    expect(badFetches).toEqual(['/assets/audio/manifest.json']);
    badBank.dispose();
  });

  it('makes zero fetches before Drive click, fetches only activeCar engine packs, evicts on setCar(), and falls back cleanly', async () => {
    const fetchedUrls: string[] = [];
    const player = new SamplePlayer(48_000);
    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'gt3',
      sink: player,
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return { ok: true, status: 200, json: async () => syntheticManifest, arrayBuffer: async () => new ArrayBuffer(16) };
      },
      decodeAudioData: async () => makeFakeDecoded(4096, 1, 48_000),
      scheduleIdle: (cb) => { queueMicrotask(cb); return 0; },
    });

    bank.setCar('p1');
    bank.setCar('gt3');
    await Promise.resolve();
    expect(fetchedUrls).toEqual([]);
    expect(player.getDecodedBytes()).toBe(0);

    bank.start();
    await bank.waitUntilIdle();
    expect(fetchedUrls).toContain('/assets/audio/manifest.json');
    expect(fetchedUrls).toContain('/assets/audio/surf_bed.m4a');
    expect(fetchedUrls).toContain('/assets/audio/cars/gt3_on_1.m4a');
    expect(fetchedUrls).toContain('/assets/audio/cars/gt3_off_1.m4a');
    expect(fetchedUrls.some((u) => u.includes('p1') || u.includes('vanquish'))).toBe(false);

    bank.setCar('p1');
    await bank.waitUntilIdle();
    expect(player.hasSample('gt3_on_1')).toBe(false);
    expect(player.hasSample('p1_on_1')).toBe(true);
    expect(fetchedUrls.filter((u) => u.includes('surf_bed')).length).toBe(1);

    bank.setCar('jesko');
    await bank.waitUntilIdle();
    expect(player.hasSample('p1_on_1')).toBe(false);
    expect(player.getSamplesForCar('jesko')).toEqual([]);
    expect(sharedEntries(syntheticManifest).map((e) => e.id)).toEqual(['surf_bed']);
    expect(carEntries(syntheticManifest, 'gt3').map((e) => e.id)).toEqual(['gt3_on_1', 'gt3_off_1']);
    bank.dispose();

    const renderer = new OfflineRenderer(48_000);
    const failBank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'w1',
      sink: renderer.graph.samples,
      fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) }),
      decodeAudioData: async () => { throw new Error('decode failed'); },
      scheduleIdle: (cb) => { queueMicrotask(cb); return 0; },
    });
    failBank.start();
    await expect(failBank.waitUntilIdle()).resolves.toBeUndefined();
    const rendered = renderer.render(0.15, () => defaultAudioFrame());
    expect(rendered.left.every((v) => Number.isFinite(v))).toBe(true);
    expect(peak(rendered.left)).toBeLessThanOrEqual(0.891);
    failBank.dispose();
  });

  it('supports ?mute&samples silent pre-loading when allowMutedFetch is enabled', async () => {
    const fetchedUrls: string[] = [];
    const posted: LoadedSample[] = [];
    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'p1',
      muted: true,
      allowMutedFetch: true,
      port: { postMessage(msg) { if (msg.type === 'sample:load') posted.push(msg.sample); } },
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return { ok: true, status: 200, json: async () => syntheticManifest, arrayBuffer: async () => new ArrayBuffer(16) };
      },
      decodeAudioData: async () => makeFakeDecoded(2048, 2, 48_000),
      scheduleIdle: (cb) => { queueMicrotask(cb); return 0; },
    });
    expect(fetchedUrls).toEqual([]);
    bank.start();
    await bank.waitUntilIdle();
    expect(fetchedUrls).toContain('/assets/audio/surf_bed.m4a');
    expect(fetchedUrls).toContain('/assets/audio/cars/p1_on_1.m4a');
    expect(posted.length).toBe(2);
    bank.dispose();
  });
});
