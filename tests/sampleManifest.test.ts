import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  dbfs,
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
import { defaultAudioFrame, type CarId, type SampleManifest } from '../src/audio/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'public/assets/audio');
const MANIFEST_PATH = path.join(AUDIO_DIR, 'manifest.json');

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
      '-v',
      'error',
      '-i',
      filePath,
      '-f',
      's16le',
      '-acodec',
      'pcm_s16le',
      '-ar',
      String(sampleRate),
      '-ac',
      String(channels),
      'pipe:1',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const sampleCount = Math.floor(raw.byteLength / (2 * channels));
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (channels === 1) {
    const left = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      left[i] = view.getInt16(i * 2, true);
    }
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

function makeFakeDecoded(frames: number, channels: 1 | 2 = 1, sampleRate = 48_000): DecodedAudioLike {
  const left = new Float32Array(frames);
  const right = channels === 2 ? new Float32Array(frames) : undefined;
  for (let i = 0; i < frames; i++) {
    const v = Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 0.4;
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
  it('ships a valid manifest with approved sources, licences, and matching sha256 checksums', () => {
    expect(existsSync(MANIFEST_PATH)).toBe(true);
    const raw = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as unknown;
    const manifest = parseManifest(raw);
    const result = validateManifest(manifest);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(manifest.entries.length).toBeGreaterThan(0);

    let sumBytes = 0;
    for (const entry of manifest.entries) {
      expect(entry.author.trim().length).toBeGreaterThan(0);
      expect(isApprovedSourceUrl(entry.sourceUrl)).toBe(true);
      expect(isApprovedLicence(entry.licence)).toBe(true);
      expect(APPROVED_LICENCES.has(entry.licence)).toBe(true);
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

  it('meets disk (< 30 MB, < 25 MiB/file) and decoded Int16 PCM (<= 32 MB shared, <= 16 MB car, <= 48 MB active) budgets', () => {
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

  it('decodes every shipped .m4a via ffmpeg and keeps every loop seam <= -50 dBFS', () => {
    const manifest = parseManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
    let actualSharedDecoded = 0;
    const actualCarDecoded = new Map<CarId, number>();
    let loopCount = 0;

    for (const entry of manifest.entries) {
      const fullPath = path.join(AUDIO_DIR, entry.path.replace(/^\/+/, ''));
      const pcm = decodeM4aWithFfmpeg(fullPath, entry.sampleRate, entry.channels);
      expect(pcm.left.length).toBeGreaterThan(0);

      const pcmBytes = pcm.left.byteLength + (pcm.right ? pcm.right.byteLength : 0);
      // Decoded byte estimate in manifest should be close to actual ffmpeg decode
      expect(Math.abs(pcmBytes - entry.decodedBytes)).toBeLessThanOrEqual(
        Math.max(16_384, entry.decodedBytes * 0.05),
      );

      if (entry.car) {
        actualCarDecoded.set(entry.car, (actualCarDecoded.get(entry.car) ?? 0) + pcmBytes);
      } else {
        actualSharedDecoded += pcmBytes;
      }

      if (entry.loopEnd > entry.loopStart) {
        loopCount++;
        expect(entry.loopEnd).toBeLessThan(pcm.left.length);

        const seamL = measureLoopSeamDbfs(pcm.left, entry.loopStart, entry.loopEnd);
        expect(seamL).toBeLessThanOrEqual(LOOP_SEAM_MAX_DBFS);
        if (pcm.right) {
          const seamR = measureLoopSeamDbfs(pcm.right, entry.loopStart, entry.loopEnd);
          expect(seamR).toBeLessThanOrEqual(LOOP_SEAM_MAX_DBFS);
        }

        // Also verify SamplePlayer crossfaded loop wrap produces no click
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
        const loopFrames48k = Math.ceil(((entry.loopEnd - entry.loopStart) / entry.sampleRate) * 48_000);
        const renderLen = Math.min(Math.max(loopFrames48k + 4096, 8192), 48_000 * 12);
        const outL = new Float32Array(renderLen);
        const outR = new Float32Array(renderLen);
        player.renderVoiceTo(voice, outL, outR);
        expect(outL.every((v) => Number.isFinite(v))).toBe(true);
        expect(outR.every((v) => Number.isFinite(v))).toBe(true);
        // Verify SamplePlayer crossfaded loop wrap matches the recording's natural step (<= -50 dBFS error)
        const wrapIdx = Math.min(
          outL.length - 4,
          Math.max(2, Math.round((entry.loopEnd / entry.sampleRate) * 48_000)),
        );
        const panScale = pcm.right ? 1 : Math.SQRT1_2;
        const expectedNatural =
          ((pcm.left[entry.loopStart]! - pcm.left[entry.loopStart - 1]!) / 32768) * panScale;
        const renderedStep = outL[wrapIdx]! - outL[wrapIdx - 1]!;
        expect(dbfs(Math.abs(renderedStep - expectedNatural))).toBeLessThanOrEqual(
          LOOP_SEAM_MAX_DBFS,
        );
      }
    }

    expect(loopCount).toBeGreaterThan(0);
    expect(actualSharedDecoded).toBeLessThanOrEqual(SHARED_DECODED_BUDGET_BYTES);
    let maxCar = 0;
    for (const bytes of actualCarDecoded.values()) {
      expect(bytes).toBeLessThanOrEqual(CAR_DECODED_BUDGET_BYTES);
      if (bytes > maxCar) maxCar = bytes;
    }
    expect(actualSharedDecoded + maxCar).toBeLessThanOrEqual(ACTIVE_DECODED_BUDGET_BYTES);
  }, 60_000);
});

describe('manifest URL & licence validation', () => {
  it('accepts only approved domains and approved licences', () => {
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

describe('SampleBank lazy loading, per-car eviction, and DSP fallback', () => {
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
        decodedBytes: 4096 * 4,
        sha256: 'a'.repeat(64),
        author: 'Test Author',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Surf.ogg',
        licence: 'CC0',
        loopStart: 0,
        loopEnd: 4000,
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
        loopStart: 0,
        loopEnd: 4000,
        car: 'gt3',
        rpm: 2500,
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
        loopStart: 0,
        loopEnd: 4000,
        car: 'gt3',
        rpm: 2500,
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
        loopStart: 0,
        loopEnd: 4000,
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
        loopStart: 0,
        loopEnd: 4000,
        car: 'vanquish',
        rpm: 2800,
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

  it('makes zero fetches before Drive click, fetches only activeCar engine packs, and evicts on setCar()', async () => {
    const fetchedUrls: string[] = [];
    const player = new SamplePlayer(48_000);

    const mockFetch = async (url: string): Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }> => {
      fetchedUrls.push(url);
      if (url.endsWith('manifest.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => syntheticManifest,
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        arrayBuffer: async () => new ArrayBuffer(16),
      };
    };

    const mockDecode = async (_buf: ArrayBuffer): Promise<DecodedAudioLike> => makeFakeDecoded(4096, 1, 48_000);

    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'gt3',
      sink: player,
      fetchImpl: mockFetch,
      decodeAudioData: mockDecode,
      scheduleIdle: (cb) => {
        queueMicrotask(cb);
        return 0;
      },
    });

    // Zero fetches before Drive click (even if setCar is called in menu)
    bank.setCar('p1');
    bank.setCar('gt3');
    await Promise.resolve();
    expect(fetchedUrls).toEqual([]);
    expect(player.getDecodedBytes()).toBe(0);

    // ?mute without allowMutedFetch still makes zero fetches on start
    bank.setMuted(true);
    bank.start();
    await bank.waitUntilIdle();
    expect(fetchedUrls).toEqual([]);

    // Unmuting triggers loading of manifest + shared + gt3 ONLY (never p1 or vanquish)
    bank.setMuted(false);
    await bank.waitUntilIdle();

    expect(fetchedUrls).toContain('/assets/audio/manifest.json');
    expect(fetchedUrls).toContain('/assets/audio/surf_bed.m4a');
    expect(fetchedUrls).toContain('/assets/audio/cars/gt3_on_1.m4a');
    expect(fetchedUrls).toContain('/assets/audio/cars/gt3_off_1.m4a');
    expect(fetchedUrls.some((u) => u.includes('p1'))).toBe(false);
    expect(fetchedUrls.some((u) => u.includes('vanquish'))).toBe(false);

    expect(player.hasSample('surf_bed')).toBe(true);
    expect(player.hasSample('gt3_on_1')).toBe(true);
    expect(player.hasSample('gt3_off_1')).toBe(true);
    expect(player.hasSample('p1_on_1')).toBe(false);
    const bytesAfterGt3 = player.getDecodedBytes();
    expect(bytesAfterGt3).toBe(4096 * 2 * 3); // 3 mono 4096-frame samples

    // Switching car to p1 evicts gt3 and loads ONLY p1 (shared stays loaded, not re-fetched)
    bank.setCar('p1');
    await bank.waitUntilIdle();

    expect(player.hasSample('surf_bed')).toBe(true);
    expect(player.hasSample('gt3_on_1')).toBe(false);
    expect(player.hasSample('gt3_off_1')).toBe(false);
    expect(player.hasSample('p1_on_1')).toBe(true);
    expect(fetchedUrls.filter((u) => u.includes('surf_bed')).length).toBe(1);
    expect(fetchedUrls.some((u) => u.includes('vanquish'))).toBe(false);
    expect(player.getDecodedBytes()).toBe(4096 * 2 * 2); // surf_bed + p1_on_1

    // Switching to a car with zero engine entries in manifest (e.g. jesko) evicts p1 cleanly with zero throw
    bank.setCar('jesko');
    await bank.waitUntilIdle();

    expect(player.hasSample('surf_bed')).toBe(true);
    expect(player.hasSample('p1_on_1')).toBe(false);
    expect(player.getSamplesForCar('jesko')).toEqual([]);
    expect(player.getDecodedBytes()).toBe(4096 * 2);

    // Helper queries match manifest partitioning
    expect(sharedEntries(syntheticManifest).map((e) => e.id)).toEqual(['surf_bed']);
    expect(carEntries(syntheticManifest, 'gt3').map((e) => e.id)).toEqual(['gt3_on_1', 'gt3_off_1']);
    expect(carEntries(syntheticManifest, 'jesko')).toEqual([]);

    bank.dispose();
  });

  it('handles missing/failed multi-RPM engine recordings gracefully with DSP fallback and finite output', async () => {
    const renderer = new OfflineRenderer(48_000);
    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'w1',
      sink: renderer.graph.samples,
      fetchImpl: async (url) => {
        if (url.endsWith('manifest.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => syntheticManifest,
            arrayBuffer: async () => new ArrayBuffer(0),
          };
        }
        return {
          ok: false,
          status: 404,
          json: async () => ({}),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      },
      decodeAudioData: async () => {
        throw new Error('decode failed');
      },
      scheduleIdle: (cb) => {
        queueMicrotask(cb);
        return 0;
      },
    });

    // Even when manifest has no entries for w1 and shared fetch 404s, zero throw
    expect(() => bank.start()).not.toThrow();
    await expect(bank.waitUntilIdle()).resolves.toBeUndefined();
    expect(renderer.graph.samples.getDecodedBytes()).toBe(0);

    // SoundGraph renders finite audio cleanly with DSP fallback
    const rendered = renderer.render(0.25, () => defaultAudioFrame());
    expect(rendered.left.every((v) => Number.isFinite(v))).toBe(true);
    expect(rendered.right.every((v) => Number.isFinite(v))).toBe(true);
    expect(peak(rendered.left)).toBeLessThanOrEqual(0.891);
    expect(peak(rendered.right)).toBeLessThanOrEqual(0.891);

    bank.dispose();
  });

  it('supports ?mute&samples silent pre-loading when allowMutedFetch is enabled', async () => {
    const fetchedUrls: string[] = [];
    const postedMessages: unknown[] = [];
    const bank = new SampleBank({
      baseUrl: '/assets/audio/',
      initialCar: 'p1',
      muted: true,
      allowMutedFetch: true,
      port: {
        postMessage(msg, _transfer) {
          postedMessages.push(msg);
        },
      },
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        if (url.endsWith('manifest.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => syntheticManifest,
            arrayBuffer: async () => new ArrayBuffer(0),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          arrayBuffer: async () => new ArrayBuffer(16),
        };
      },
      decodeAudioData: async () => makeFakeDecoded(2048, 2, 48_000),
      scheduleIdle: (cb) => {
        queueMicrotask(cb);
        return 0;
      },
    });

    // Zero fetches before start()
    expect(fetchedUrls).toEqual([]);
    bank.start();
    await bank.waitUntilIdle();

    expect(fetchedUrls).toContain('/assets/audio/manifest.json');
    expect(fetchedUrls).toContain('/assets/audio/surf_bed.m4a');
    expect(fetchedUrls).toContain('/assets/audio/cars/p1_on_1.m4a');
    expect(fetchedUrls.some((u) => u.includes('gt3'))).toBe(false);
    expect(postedMessages.length).toBe(2);

    bank.dispose();
  });
});
