import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import path from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { SoundGraph } from '../src/audio/mixer/graph';
import { dbfs, goertzel, OfflineRenderer, rms } from '../src/audio/offline';
import { parseManifest } from '../src/audio/samples/manifest';
import { defaultAudioFrame, type AudioFrame, type LoadedSample } from '../src/audio/types';
import { BRIDGE_JOINT_SPACING_M, ChassisDsp, RUMBLE_GROOVE_M } from '../src/audio/world/chassisDsp';
import { EnvDsp } from '../src/audio/world/envDsp';
import { townInCell, townWeight } from '../src/world/towns';
import { tunnelAt, tunnelInCell } from '../src/world/tunnels';

const RATE = 48_000;
const ROOT = path.resolve(import.meta.dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'public/assets/audio');

function makeFrame(overrides: {
  speed?: number;
  slip?: number;
  offroad?: number;
  scrape?: number;
  rumble?: -1 | 0 | 1;
  tyreDamaged?: boolean;
  radiatorDamage?: number;
  bridgeJoint?: boolean;
  wet?: number;
  brake?: number;
  walls?: number;
  bridge?: boolean;
  tunnel?: number;
  town?: number;
  conditions?: AudioFrame['env']['conditions'];
  seaPan?: number;
  view?: AudioFrame['camera']['view'];
  wheelSide?: -1 | 1;
} = {}): AudioFrame {
  const base = defaultAudioFrame();
  const speed = overrides.speed ?? 0;
  return {
    ...base,
    engine: {
      ...base.engine,
      speed,
      brake: overrides.brake ?? 0,
    },
    chassis: {
      speed,
      slip: overrides.slip ?? 0,
      offroad: overrides.offroad ?? 0,
      scrape: overrides.scrape ?? 0,
      rumble: overrides.rumble ?? 0,
      tyreDamaged: overrides.tyreDamaged ?? false,
      radiatorDamage: overrides.radiatorDamage ?? 0,
      bridgeJoint: overrides.bridgeJoint ?? false,
      wet: overrides.wet ?? 0,
    },
    env: {
      walls: overrides.walls ?? 0,
      bridge: overrides.bridge ?? false,
      tunnel: overrides.tunnel ?? 0,
      town: overrides.town ?? 0,
      conditions: overrides.conditions ?? 'golden',
      seaPan: overrides.seaPan ?? 1,
    },
    camera: {
      ...base.camera,
      view: overrides.view ?? 'chase',
      wheelSide: overrides.wheelSide,
    },
  };
}

function bandEnergy(samples: Float32Array, minHz: number, maxHz: number, bins = 40): number {
  const ratio = Math.pow(maxHz / minHz, 1 / Math.max(1, bins - 1));
  let sum = 0;
  let f = minHz;
  for (let i = 0; i < bins; i++) {
    const m = goertzel(samples, f, RATE);
    sum += m * m;
    f *= ratio;
  }
  return Math.sqrt(sum / bins);
}

function peakFreqInRange(
  samples: Float32Array,
  minHz: number,
  maxHz: number,
  stepHz: number,
): { freq: number; mag: number } {
  let bestFreq = minHz;
  let bestMag = -1;
  for (let f = minHz; f <= maxHz; f += stepHz) {
    const m = goertzel(samples, f, RATE);
    if (m > bestMag) {
      bestMag = m;
      bestFreq = f;
    }
  }
  return { freq: bestFreq, mag: bestMag };
}

function monoMix(left: Float32Array, right: Float32Array, startSample = 0): Float32Array {
  const len = Math.max(0, Math.min(left.length, right.length) - startSample);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = 0.5 * (left[startSample + i]! + right[startSample + i]!);
  }
  return out;
}

function maxSampleJump(samples: Float32Array, start = 1): number {
  let maxJ = 0;
  for (let i = Math.max(1, start); i < samples.length; i++) {
    const d = Math.abs(samples[i]! - samples[i - 1]!);
    if (d > maxJ) maxJ = d;
  }
  return maxJ;
}

function decodeM4aToLoadedSample(entryId: string): LoadedSample | null {
  const manifest = parseManifest(JSON.parse(readFileSync(path.join(AUDIO_DIR, 'manifest.json'), 'utf8')));
  const entry = manifest.entries.find((e) => e.id === entryId);
  if (!entry) return null;
  const fullPath = path.join(AUDIO_DIR, entry.path);
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', fullPath, '-f', 's16le', '-ac', String(entry.channels), '-ar', String(entry.sampleRate), 'pipe:1'],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  if (entry.channels === 2) {
    const frames = Math.floor(samples.length / 2);
    const left = new Int16Array(frames);
    const right = new Int16Array(frames);
    for (let i = 0; i < frames; i++) {
      left[i] = samples[i * 2]!;
      right[i] = samples[i * 2 + 1]!;
    }
    return {
      id: entry.id,
      sampleRate: entry.sampleRate,
      channels: 2,
      left,
      right,
      loopStart: entry.loopStart,
      loopEnd: entry.loopEnd,
      crossfadeSamples: entry.crossfadeSamples,
    };
  }
  return {
    id: entry.id,
    sampleRate: entry.sampleRate,
    channels: 1,
    left: samples,
    loopStart: entry.loopStart,
    loopEnd: entry.loopEnd,
    crossfadeSamples: entry.crossfadeSamples,
  };
}

function createWorldRenderer(withSamples: readonly string[] = []): {
  renderer: OfflineRenderer;
  chassis: ChassisDsp;
  env: EnvDsp;
} {
  const renderer = new OfflineRenderer(RATE);
  const chassis = new ChassisDsp(RATE, renderer.graph.samples);
  const env = new EnvDsp(RATE, renderer.graph.samples);
  renderer.graph.registerModule(chassis);
  renderer.graph.registerModule(env);
  for (const id of withSamples) {
    const loaded = decodeM4aToLoadedSample(id);
    if (loaded) renderer.graph.samples.loadSample(loaded);
  }
  return { renderer, chassis, env };
}

describe('S4: Chassis, Road, Weather, Coast & Town Soundscape', () => {
  it('rumble strip at 20 m/s peaks within ±3% of 62.5 Hz and is ≥ 4 dB louder on active side', () => {
    expect(RUMBLE_GROOVE_M).toBeCloseTo(0.32, 4);
    const expectedHz = 20 / RUMBLE_GROOVE_M; // 62.5 Hz

    for (const side of [-1, 1] as const) {
      const renderer = new OfflineRenderer(RATE);
      const chassis = new ChassisDsp(RATE, renderer.graph.samples);
      renderer.graph.registerModule(chassis);
      const frame = makeFrame({ speed: 20, rumble: side, seaPan: 0 });
      const out = renderer.render(1.2, () => frame);

      const start = Math.floor(0.25 * RATE);
      const active = side === -1 ? out.left.subarray(start) : out.right.subarray(start);
      const opposite = side === -1 ? out.right.subarray(start) : out.left.subarray(start);

      const peak = peakFreqInRange(active, 45, 85, 0.5);
      expect(peak.freq).toBeGreaterThanOrEqual(expectedHz * 0.97);
      expect(peak.freq).toBeLessThanOrEqual(expectedHz * 1.03);

      const activeBand = bandEnergy(active, 52, 76, 16);
      const oppBand = bandEnergy(opposite, 52, 76, 16);
      const ildDb = dbfs(activeBand) - dbfs(oppBand);
      expect(ildDb).toBeGreaterThanOrEqual(4.0);
    }
  });

  it('wet road adds ≥ 6 dB in 2–6 kHz over dry asphalt at equal speed', () => {
    const renderRoad = (wet: number): Float32Array => {
      const renderer = new OfflineRenderer(RATE);
      renderer.graph.registerModule(new ChassisDsp(RATE, renderer.graph.samples));
      const frame = makeFrame({ speed: 30, wet });
      const out = renderer.render(1.4, () => frame);
      return monoMix(out.left, out.right, Math.floor(0.35 * RATE));
    };

    const dry = renderRoad(0);
    const wet = renderRoad(1);
    const dryHi = bandEnergy(dry, 2000, 6000, 36);
    const wetHi = bandEnergy(wet, 2000, 6000, 36);
    const deltaDb = dbfs(wetHi) - dbfs(dryHi);
    expect(deltaDb).toBeGreaterThanOrEqual(6.0);
  });

  it('cockpit vs. exterior rain shifts spectral tilt by ≥ 4 dB', () => {
    const measureRainTilt = (view: 'chase' | 'cockpit'): number => {
      const { renderer } = createWorldRenderer();
      const frame = makeFrame({ speed: 0, conditions: 'rain', wet: 1, view });
      const out = renderer.render(1.8, () => frame);
      const mono = monoMix(out.left, out.right, Math.floor(0.35 * RATE));
      const low = bandEnergy(mono, 180, 1000, 28);
      const high = bandEnergy(mono, 2200, 8000, 32);
      return dbfs(high) - dbfs(low);
    };

    const extTilt = measureRainTilt('chase');
    const cabTilt = measureRainTilt('cockpit');
    expect(extTilt - cabTilt).toBeGreaterThanOrEqual(4.0);
  });

  it('fog triggers a 140–220 Hz foghorn clearly above clear golden ambience', () => {
    const renderCond = (conditions: AudioFrame['env']['conditions']): Float32Array => {
      const renderer = new OfflineRenderer(RATE);
      renderer.graph.registerModule(new EnvDsp(RATE, renderer.graph.samples));
      const frame = makeFrame({ speed: 0, conditions, seaPan: 1 });
      const out = renderer.render(4.5, () => frame);
      return monoMix(out.left, out.right, Math.floor(0.2 * RATE));
    };

    const fog = renderCond('fog');
    const golden = renderCond('golden');
    const fogBand = bandEnergy(fog, 140, 220, 24);
    const goldBand = bandEnergy(golden, 140, 220, 24);
    expect(dbfs(fogBand) - dbfs(goldBand)).toBeGreaterThanOrEqual(6.0);

    // Peak within 110..280 Hz must sit inside 140..220 Hz
    const peak = peakFreqInRange(fog, 110, 280, 1);
    expect(peak.freq).toBeGreaterThanOrEqual(140);
    expect(peak.freq).toBeLessThanOrEqual(220);
  });

  it('night idle raises 3.5–6.5 kHz crickets by ≥ 5 dB over golden', () => {
    const renderCond = (conditions: AudioFrame['env']['conditions']): Float32Array => {
      const renderer = new OfflineRenderer(RATE);
      renderer.graph.registerModule(new EnvDsp(RATE, renderer.graph.samples));
      const frame = makeFrame({ speed: 0, conditions, seaPan: 1 });
      const out = renderer.render(3.0, () => frame);
      return monoMix(out.left, out.right, Math.floor(0.3 * RATE));
    };

    const night = renderCond('night');
    const golden = renderCond('golden');
    const nightCrickets = bandEnergy(night, 3500, 6500, 36);
    const goldenHi = bandEnergy(golden, 3500, 6500, 36);
    expect(dbfs(nightCrickets) - dbfs(goldenHi)).toBeGreaterThanOrEqual(5.0);
  });

  it('bridge expansion joints pulse every 25 m / speed ± 20 ms', () => {
    expect(BRIDGE_JOINT_SPACING_M).toBe(25);
    const speed = 25; // expected period = 1.000 s
    const expectedPeriod = BRIDGE_JOINT_SPACING_M / speed;

    const renderer = new OfflineRenderer(RATE);
    renderer.graph.registerModule(new ChassisDsp(RATE, renderer.graph.samples));
    const frame = makeFrame({ speed, bridge: true, wet: 0 });
    const out = renderer.render(3.6, () => frame);
    const mono = monoMix(out.left, out.right);

    // Measure low-mid energy envelope (60..320 Hz deck thump) in 10 ms hops
    const hop = Math.round(0.01 * RATE);
    const win = Math.round(0.04 * RATE);
    const env: number[] = [];
    for (let pos = 0; pos + win <= mono.length; pos += hop) {
      const slice = mono.subarray(pos, pos + win);
      env.push(bandEnergy(slice, 75, 260, 10));
    }
    const median = [...env].sort((a, b) => a - b)[Math.floor(env.length * 0.5)]!;
    const thresh = median * 2.1;

    // Detect pulse onsets (separated by at least 0.35 s so front+rear axle pair counts as one joint)
    const peaksSec: number[] = [];
    let lastPeak = -1;
    for (let i = 1; i < env.length - 1; i++) {
      const t = (i * hop) / RATE;
      if (t < 0.15) continue;
      if (env[i]! > thresh && env[i]! >= env[i - 1]! && env[i]! >= env[i + 1]! && t - lastPeak > 0.35) {
        peaksSec.push(t);
        lastPeak = t;
      }
    }

    expect(peaksSec.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < peaksSec.length; i++) {
      const dt = peaksSec[i]! - peaksSec[i - 1]!;
      expect(Math.abs(dt - expectedPeriod)).toBeLessThanOrEqual(0.02);
    }
  });

  it('surf pans toward seaPan with ≥ 3 dB ILD on both sides', () => {
    for (const seaPan of [1, -1] as const) {
      const renderer = new OfflineRenderer(RATE);
      renderer.graph.registerModule(new EnvDsp(RATE, renderer.graph.samples));
      const frame = makeFrame({ speed: 0, conditions: 'golden', seaPan });
      const out = renderer.render(2.5, () => frame);
      const start = Math.floor(0.35 * RATE);
      const rL = rms(out.left.subarray(start));
      const rR = rms(out.right.subarray(start));
      const ildDb = dbfs(rR) - dbfs(rL);
      if (seaPan > 0) {
        expect(ildDb).toBeGreaterThanOrEqual(3.0);
      } else {
        expect(-ildDb).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it('tunnel crossfade has max sample jump ≤ 0.05 and smoothly ducks outdoor ambience', () => {
    const tunnel = tunnelInCell(1);
    expect(tunnel).not.toBeNull();
    const { renderer } = createWorldRenderer();

    // Drive from open coast before portal into the tunnel bore and back out (using real tunnelAt)
    const speed = 40;
    const startS = tunnel!.start - 30;
    const out = renderer.render(4.5, (t) => {
      const s = startS + t * speed;
      const tun = t > 3.2 ? 0 : tunnelAt(s); // also test abrupt drop at t=3.2 to verify click-free smoothing
      return makeFrame({ speed, conditions: 'rain', wet: 1 - tun, tunnel: tun, seaPan: 1 });
    });

    const maxL = maxSampleJump(out.left, Math.floor(0.1 * RATE));
    const maxR = maxSampleJump(out.right, Math.floor(0.1 * RATE));
    expect(Math.max(maxL, maxR)).toBeLessThanOrEqual(0.05);

    // Outdoor rain/surf ambience should be strongly attenuated deep inside the tunnel
    const openOnly = new OfflineRenderer(RATE);
    openOnly.graph.registerModule(new EnvDsp(RATE, openOnly.graph.samples));
    const openOut = openOnly.render(1.5, () => makeFrame({ speed: 0, conditions: 'rain', tunnel: 0 }));

    const tunOnly = new OfflineRenderer(RATE);
    tunOnly.graph.registerModule(new EnvDsp(RATE, tunOnly.graph.samples));
    const tunOut = tunOnly.render(1.5, () => makeFrame({ speed: 0, conditions: 'rain', tunnel: 1 }));

    const openRms = rms(monoMix(openOut.left, openOut.right, Math.floor(0.4 * RATE)));
    const tunRms = rms(monoMix(tunOut.left, tunOut.right, Math.floor(0.4 * RATE)));
    expect(dbfs(openRms) - dbfs(tunRms)).toBeGreaterThanOrEqual(12.0);
  });

  it('supports tyre squeal, offroad gravel, town ambience (real townWeight), and wheel-view panning', () => {
    // 1. Tyre slip squeal
    const rDry = new OfflineRenderer(RATE);
    rDry.graph.registerModule(new ChassisDsp(RATE, rDry.graph.samples));
    const noSlip = rDry.render(1.0, () => makeFrame({ speed: 25, slip: 0 }));

    const rSlip = new OfflineRenderer(RATE);
    rSlip.graph.registerModule(new ChassisDsp(RATE, rSlip.graph.samples));
    const hiSlip = rSlip.render(1.0, () => makeFrame({ speed: 25, slip: 0.85 }));
    const squealGainDb =
      dbfs(bandEnergy(monoMix(hiSlip.left, hiSlip.right, Math.floor(0.25 * RATE)), 650, 2200, 28)) -
      dbfs(bandEnergy(monoMix(noSlip.left, noSlip.right, Math.floor(0.25 * RATE)), 650, 2200, 28));
    expect(squealGainDb).toBeGreaterThanOrEqual(6.0);

    // 2. Offroad gravel
    const rGrav = new OfflineRenderer(RATE);
    rGrav.graph.registerModule(new ChassisDsp(RATE, rGrav.graph.samples));
    const gravel = rGrav.render(1.0, () => makeFrame({ speed: 20, offroad: 1 }));
    const gravelGainDb =
      dbfs(bandEnergy(monoMix(gravel.left, gravel.right, Math.floor(0.25 * RATE)), 1200, 5000, 28)) -
      dbfs(bandEnergy(monoMix(noSlip.left, noSlip.right, Math.floor(0.25 * RATE)), 1200, 5000, 28));
    expect(gravelGainDb).toBeGreaterThanOrEqual(4.0);

    // 3. Town ambience using real townWeight(s)
    const town = townInCell(0);
    expect(town).not.toBeNull();
    const wTown = townWeight((town!.streetStart + town!.end) * 0.5);
    expect(wTown).toBeGreaterThan(0.9);
    const rCoast = new OfflineRenderer(RATE);
    rCoast.graph.registerModule(new EnvDsp(RATE, rCoast.graph.samples));
    const coastIdle = rCoast.render(1.5, () => makeFrame({ speed: 0, town: 0, seaPan: 1 }));
    const rTown = new OfflineRenderer(RATE);
    rTown.graph.registerModule(new EnvDsp(RATE, rTown.graph.samples));
    const townIdle = rTown.render(1.5, () => makeFrame({ speed: 0, town: wTown, seaPan: 1 }));
    const townMidDb =
      dbfs(bandEnergy(monoMix(townIdle.left, townIdle.right, Math.floor(0.3 * RATE)), 220, 1400, 24)) -
      dbfs(bandEnergy(monoMix(coastIdle.left, coastIdle.right, Math.floor(0.3 * RATE)), 220, 1400, 24));
    expect(townMidDb).toBeGreaterThanOrEqual(2.0);

    // 4. Wheel camera pans tyre/road toward wheelSide
    const rWheel = new OfflineRenderer(RATE);
    rWheel.graph.registerModule(new ChassisDsp(RATE, rWheel.graph.samples));
    const wheelOut = rWheel.render(1.0, () => makeFrame({ speed: 28, slip: 0.4, view: 'wheel', wheelSide: -1 }));
    const wStart = Math.floor(0.25 * RATE);
    expect(dbfs(rms(wheelOut.left.subarray(wStart))) - dbfs(rms(wheelOut.right.subarray(wStart)))).toBeGreaterThanOrEqual(3.0);
  });

  it('blends real shared .m4a samples cleanly with finite output, no clicks, and no subnormals', () => {
    const sharedIds = [
      'surf_bed',
      'wave_break_1',
      'gulls_1',
      'rain_ext',
      'rain_int',
      'foghorn',
      'night_crickets',
      'tyre_squeal',
      'puddle_splash',
      'wind_ext',
    ];
    const { renderer, chassis, env } = createWorldRenderer(sharedIds);
    const out = renderer.render(2.5, (t) => {
      const cond = t < 0.8 ? 'golden' : t < 1.6 ? 'rain' : 'night';
      return makeFrame({
        speed: 25,
        slip: t > 0.5 && t < 1.1 ? 0.6 : 0,
        wet: cond === 'rain' ? 1 : 0,
        conditions: cond,
        seaPan: 1,
        view: t > 1.2 && t < 1.6 ? 'cockpit' : 'chase',
      });
    });

    for (let i = 0; i < out.left.length; i++) {
      expect(Number.isFinite(out.left[i]!)).toBe(true);
      expect(Number.isFinite(out.right[i]!)).toBe(true);
      expect(Math.abs(out.left[i]!)).toBeLessThanOrEqual(0.892);
      expect(Math.abs(out.right[i]!)).toBeLessThanOrEqual(0.892);
    }
    expect(maxSampleJump(out.left, Math.floor(0.05 * RATE))).toBeLessThanOrEqual(0.15);
    expect(chassis.hasSubnormalState()).toBe(false);
    expect(env.hasSubnormalState()).toBe(false);
  });

  it('maintains zero-allocation steady-state rendering in SoundGraph with shared samples loaded', async () => {
    const graph = new SoundGraph(RATE, 128);
    const chassis = new ChassisDsp(RATE, graph.samples);
    const env = new EnvDsp(RATE, graph.samples);
    graph.registerModule(chassis);
    graph.registerModule(env);
    for (const id of [
      'surf_bed', 'rain_ext', 'rain_int', 'night_crickets', 'town_bed',
      'tyre_squeal', 'wind_ext', 'gravel_loop', 'tyre_roll_dry', 'tyre_roll_wet',
    ]) {
      const loaded = decodeM4aToLoadedSample(id);
      if (loaded) graph.samples.loadSample(loaded);
    }
    const outL = new Float32Array(128);
    const outR = new Float32Array(128);
    const frame = makeFrame({ speed: 32, wet: 0.8, slip: 0.3, rumble: 1, bridge: true, conditions: 'rain', town: 0.5 });

    // Warmup JIT past loop crossfades of all loaded shared beds (~10.7 s)
    graph.setFrame(frame);
    for (let i = 0; i < 4000; i++) graph.render(outL, outR);

    type ProfNode = { callFrame: { url: string; functionName: string; lineNumber?: number }; selfSize?: number; children?: unknown[] };
    let gcCount = 0;
    const obs = new PerformanceObserver((list) => { gcCount += list.getEntries().length; });
    obs.observe({ entryTypes: ['gc'] });
    const session = new Session();
    session.connect();
    await session.post('HeapProfiler.enable');
    await session.post('HeapProfiler.startSampling', {
      samplingInterval: 256,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    } as Record<string, unknown>);
    const sampleQuanta = 4000;
    for (let i = 0; i < sampleQuanta; i++) graph.render(outL, outR);
    const { profile } = (await session.post('HeapProfiler.stopSampling')) as { profile: { head: ProfNode } };
    session.disconnect();
    obs.disconnect();

    let audioBytes = 0;
    const bySite = new Map<string, number>();
    const walk = (node: ProfNode, audioRoot: string | null): void => {
      const isAudio = /src\/audio/.test(node.callFrame.url);
      const site = isAudio
        ? `${node.callFrame.functionName}@${node.callFrame.url.split('/src/')[1]}:${(node.callFrame.lineNumber ?? 0) + 1}`
        : audioRoot;
      if (site && node.selfSize) {
        audioBytes += node.selfSize;
        bySite.set(site, (bySite.get(site) ?? 0) + node.selfSize);
      }
      if (node.children) for (const c of node.children as ProfNode[]) walk(c, site);
    };
    walk(profile.head, null);
    const bytesPerQ = audioBytes / sampleQuanta;
    const top = [...bySite.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}=${(v / sampleQuanta).toFixed(2)}B/q`).join(', ');
    expect(bytesPerQ, `steady alloc sites: ${top}`).toBeLessThan(8);
    expect(gcCount).toBeLessThanOrEqual(1);
    expect(chassis.hasSubnormalState()).toBe(false);
    expect(env.hasSubnormalState()).toBe(false);
  });
});
