import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import path from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { SoundGraph } from '../src/audio/mixer/graph';
import { dbfs, goertzel, integratedLufs, OfflineRenderer, peak, rms } from '../src/audio/offline';
import { parseManifest } from '../src/audio/samples/manifest';
import {
  defaultAudioFrame,
  type AudioEvent,
  type AudioFrame,
  type LoadedSample,
  type PoliceAudioState,
  type SirenMode,
  type TrafficAudioVoice,
} from '../src/audio/types';
import { ChassisDsp } from '../src/audio/world/chassisDsp';
import { EnvDsp } from '../src/audio/world/envDsp';
import { EventsDsp } from '../src/audio/world/eventsDsp';
import { fromPoliceSound, PoliceDsp } from '../src/audio/world/policeDsp';
import { curvedRoadVelocity, TrafficDsp, trafficKindFromSpec } from '../src/audio/world/trafficDsp';
import { carById } from '../src/car/catalog';
import { lateralX, roadHeading, roadY } from '../src/world/road';

const RATE = 48_000;
const ROOT = path.resolve(import.meta.dirname, '..');
const AUDIO_DIR = path.join(ROOT, 'public/assets/audio');

function monoMix(left: Float32Array, right: Float32Array, start = 0, end = left.length): Float32Array {
  const len = Math.max(0, Math.min(end, left.length, right.length) - start);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = 0.5 * (left[start + i]! + right[start + i]!);
  return out;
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

function bandEnergy(samples: Float32Array, minHz: number, maxHz: number, bins = 36): number {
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

function decodeSharedSample(id: string): LoadedSample | null {
  const manifest = parseManifest(JSON.parse(readFileSync(path.join(AUDIO_DIR, 'manifest.json'), 'utf8')));
  const entry = manifest.entries.find((e) => e.id === id);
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
      id: entry.id, sampleRate: entry.sampleRate, channels: 2, left, right,
      loopStart: entry.loopStart, loopEnd: entry.loopEnd, crossfadeSamples: entry.crossfadeSamples,
    };
  }
  return {
    id: entry.id, sampleRate: entry.sampleRate, channels: 1, left: samples,
    loopStart: entry.loopStart, loopEnd: entry.loopEnd, crossfadeSamples: entry.crossfadeSamples,
  };
}

function cameraAtRoad(s: number, speed: number, cut = false): AudioFrame {
  const base = defaultAudioFrame();
  const h = roadHeading(s);
  const pos: [number, number, number] = [lateralX(s, 1.8), roadY(s) + 1.6, -s];
  const fwd: [number, number, number] = [Math.sin(h), 0, -Math.cos(h)];
  const right: [number, number, number] = [Math.cos(h), 0, Math.sin(h)];
  const vel = curvedRoadVelocity(s, speed, 1);
  return {
    ...base,
    engine: { ...base.engine, speed },
    chassis: { ...base.chassis, speed },
    camera: {
      ...base.camera,
      view: 'chase',
      pos,
      fwd,
      right,
      carPos: pos,
      carVel: vel,
      cut,
    },
  };
}

describe('S5: Traffic, Police, Crashes, bendAhead & Game/UI Audio', () => {
  it('curved-road passing vehicle achieves Doppler > 1.12 closing and < 0.89 receding', () => {
    // Pick a genuinely curved stretch of Coastline road where |roadHeading(s)| > 0.25 rad
    let curveS = 500;
    for (let s = 200; s < 5000; s += 20) {
      if (Math.abs(roadHeading(s)) > 0.35) {
        curveS = s;
        break;
      }
    }
    const h = roadHeading(curveS);
    expect(Math.abs(h)).toBeGreaterThan(0.25);

    const measurePassPitch = (phase: 'rest' | 'closing' | 'receding'): number => {
      const renderer = new OfflineRenderer(RATE);
      const traffic = new TrafficDsp(RATE, renderer.graph.samples);
      renderer.graph.registerModule(traffic);

      const playerSpeed = phase === 'rest' ? 0 : 28;
      const npcSpeed = phase === 'rest' ? 0 : 28;
      const fwdX = Math.sin(h);
      const fwdZ = -Math.cos(h);
      const rightX = Math.cos(h);
      const rightZ = Math.sin(h);
      const basePos: [number, number, number] = [lateralX(curveS, 1.8), roadY(curveS) + 1.4, -curveS];
      const npcVel: [number, number, number] = phase === 'rest' ? [0, 0, 0] : [-fwdX * npcSpeed, 0, -fwdZ * npcSpeed];

      // Place vehicle along the curved road tangent ahead (closing) or behind (receding)
      const signedDist = phase === 'closing' ? 18 : phase === 'receding' ? -18 : 12;
      const srcPos: [number, number, number] = [
        basePos[0] + fwdX * signedDist - rightX * 3.2,
        basePos[1],
        basePos[2] + fwdZ * signedDist - rightZ * 3.2,
      ];

      const frame = cameraAtRoad(curveS, playerSpeed, true);
      const voice: TrafficAudioVoice = {
        id: 1,
        kind: 'four',
        pos: srcPos,
        vel: npcVel,
        speed: npcSpeed,
        accel: 0,
        horn: true,
        airBrake: false,
      };
      renderer.graph.setFrame(frame);
      renderer.graph.setTraffic([voice]);
      const out = renderer.render(0.5, () => {
        renderer.graph.setTraffic([voice]);
        return frame;
      });
      const mono = monoMix(out.left, out.right, Math.floor(0.15 * RATE));
      return peakFreqInRange(mono, 260, 620, 1).freq;
    };

    const fRest = measurePassPitch('rest');
    const fClose = measurePassPitch('closing');
    const fRecede = measurePassPitch('receding');

    expect(fClose / fRest).toBeGreaterThan(1.12);
    expect(fRecede / fRest).toBeLessThan(0.89);
  });

  it('truck horn peaks < 230 Hz while bike horn peaks > 480 Hz, and truck airBrake hisses', () => {
    expect(trafficKindFromSpec('semi', 'diesel')).toBe('truck');
    expect(trafficKindFromSpec('bus', 'diesel')).toBe('bus');
    expect(trafficKindFromSpec('sportbike', 'bike')).toBe('bike');
    expect(trafficKindFromSpec('jesko', 'sports')).toBe('supercar');

    const renderKind = (kind: TrafficAudioVoice['kind'], horn: boolean, airBrake: boolean): Float32Array => {
      const renderer = new OfflineRenderer(RATE);
      const traffic = new TrafficDsp(RATE, renderer.graph.samples);
      renderer.graph.registerModule(traffic);
      const frame = defaultAudioFrame();
      const voice: TrafficAudioVoice = {
        id: 10,
        kind,
        pos: [2, 1.4, -10],
        vel: [0, 0, 0],
        speed: 18,
        accel: 0,
        horn,
        airBrake,
      };
      const out = renderer.render(0.65, () => {
        renderer.graph.setTraffic([voice]);
        return frame;
      });
      return monoMix(out.left, out.right, Math.floor(0.15 * RATE));
    };

    const truckHorn = renderKind('truck', true, false);
    const bikeHorn = renderKind('bike', true, false);
    const truckPeak = peakFreqInRange(truckHorn, 120, 420, 1);
    const bikePeak = peakFreqInRange(bikeHorn, 350, 900, 1);
    expect(truckPeak.freq).toBeLessThan(230);
    expect(bikePeak.freq).toBeGreaterThan(480);

    // Air brake adds noticeable high-frequency pneumatic hiss over engine alone
    const truckDry = renderKind('truck', false, false);
    const truckBrake = renderKind('truck', false, true);
    const hissDb = dbfs(bandEnergy(truckBrake, 2000, 6000)) - dbfs(bandEnergy(truckDry, 2000, 6000));
    expect(hissDb).toBeGreaterThanOrEqual(5.0);
  });

  it('police sirens sweep 650–1500 Hz with wail at 0.15–0.3 Hz and yelp at 2.5–4 Hz', () => {
    const trackSweep = (mode: 'wail' | 'yelp', seconds: number, hopSec: number): {
      minHz: number;
      maxHz: number;
      cyclesPerSec: number;
    } => {
      const renderer = new OfflineRenderer(RATE);
      const police = new PoliceDsp(RATE, renderer.graph.samples);
      renderer.graph.registerModule(police);
      const frame = defaultAudioFrame();
      const state: PoliceAudioState = {
        units: [{ id: 1, pos: [0, 1.4, -14], vel: [0, 0, 0], siren: mode }],
        helicopter: null,
      };
      const out = renderer.render(seconds, () => {
        renderer.graph.setPolice(state);
        return frame;
      });
      const mono = monoMix(out.left, out.right);
      const win = Math.round(hopSec * 1.4 * RATE);
      const hop = Math.round(hopSec * RATE);
      const freqs: number[] = [];
      for (let pos = Math.round(0.1 * RATE); pos + win <= mono.length; pos += hop) {
        freqs.push(peakFreqInRange(mono.subarray(pos, pos + win), 550, 1650, 10).freq);
      }
      const minHz = Math.min(...freqs);
      const maxHz = Math.max(...freqs);
      const mid = (minHz + maxHz) * 0.5;
      let upCrossings = 0;
      for (let i = 1; i < freqs.length; i++) {
        if (freqs[i - 1]! < mid && freqs[i]! >= mid) upCrossings++;
      }
      const spanSec = ((freqs.length - 1) * hop) / RATE;
      return { minHz, maxHz, cyclesPerSec: upCrossings / spanSec };
    };

    const wail = trackSweep('wail', 10.0, 0.1);
    expect(wail.minHz).toBeGreaterThanOrEqual(650);
    expect(wail.minHz).toBeLessThanOrEqual(760);
    expect(wail.maxHz).toBeGreaterThanOrEqual(1350);
    expect(wail.maxHz).toBeLessThanOrEqual(1500);
    expect(wail.cyclesPerSec).toBeGreaterThanOrEqual(0.15);
    expect(wail.cyclesPerSec).toBeLessThanOrEqual(0.30);

    const yelp = trackSweep('yelp', 3.0, 0.025);
    expect(yelp.minHz).toBeGreaterThanOrEqual(650);
    expect(yelp.minHz).toBeLessThanOrEqual(820);
    expect(yelp.maxHz).toBeGreaterThanOrEqual(1320);
    expect(yelp.maxHz).toBeLessThanOrEqual(1500);
    expect(yelp.cyclesPerSec).toBeGreaterThanOrEqual(2.5);
    expect(yelp.cyclesPerSec).toBeLessThanOrEqual(4.0);
  });

  it('switches the patrol recordings without leaking voices, muffles them inside and releases on shutdown', () => {
    const r = new OfflineRenderer(RATE);
    r.graph.registerModule(new PoliceDsp(RATE, r.graph.samples));
    r.graph.setCar('patrol');
    for (const id of ['patrol_wail', 'patrol_yelp', 'patrol_phaser']) {
      r.graph.samples.loadSample({ ...decodeSharedSample(id)!, car: 'patrol' });
    }
    const base = defaultAudioFrame();
    const play = (siren: SirenMode, view: 'chase' | 'cockpit') => {
      r.graph.setPolice({ units: [{ id: 1, pos: [0, 1.4, 0], vel: [0, 0, 0], siren }], helicopter: null });
      const out = r.render(1, () => ({ ...base, camera: { ...base.camera, view } }));
      expect(r.graph.samples.activeVoiceCount()).toBe(['wail', 'yelp', 'phaser'].includes(siren) ? 1 : 0);
      return integratedLufs(out.left.subarray(RATE / 2), out.right.subarray(RATE / 2), RATE);
    };
    expect(play('wail', 'chase')).toBeGreaterThan(-40);
    const outside = play('yelp', 'chase');
    expect(play('yelp', 'cockpit')).toBeLessThan(outside);
    expect(play('phaser', 'chase')).toBeGreaterThan(-40);
    expect(play('horn', 'chase')).toBeGreaterThan(-40);
    expect(play('hiLo', 'chase')).toBeGreaterThan(-40);
    expect(play('wail', 'chase')).toBeGreaterThan(-40);
    play('off', 'cockpit');
  });

  it('alternates the two HiLo notes once a second and voices the air horn as a chord', () => {
    const r = new OfflineRenderer(RATE);
    r.graph.registerModule(new PoliceDsp(RATE));
    const unit = { id: 1, pos: [0, 1.4, -14], vel: [0, 0, 0] } as const;
    r.graph.setPolice({ units: [{ ...unit, siren: 'hiLo' }], helicopter: null });
    const out = r.render(2.5).left;
    const note = (t: number) => peakFreqInRange(out.subarray(t * RATE, (t + 0.2) * RATE), 500, 700, 5).freq;
    expect([note(0.2), note(1.2), note(2.2)]).toEqual([550, 650, 550]);
    r.graph.setPolice({ units: [{ ...unit, siren: 'horn' }], helicopter: null });
    const horn = r.render(1).left.subarray(RATE / 2);
    expect(peakFreqInRange(horn, 350, 400, 1).freq).toBe(370);
    expect(peakFreqInRange(horn, 420, 460, 1).freq).toBe(443);
  });

  it.each(['wail', 'hiLo', 'horn'] as const)('scales %s through zero independently of the helicopter', (siren) => {
    const unit = { id: 1, pos: [0, 1.4, -14], vel: [0, 0, 0], siren } as const;
    const helicopter = { active: true, pos: [12, 34, -28], vel: [0, 0, 0] } as const;
    const recorded = siren === 'wail' ? decodeSharedSample('patrol_wail') : null;
    const play = (volume?: number, rotor = false) => {
      const r = new OfflineRenderer(RATE);
      r.graph.registerModule(new PoliceDsp(RATE, r.graph.samples));
      r.graph.setCar('patrol');
      if (recorded) r.graph.samples.loadSample({ ...recorded, car: 'patrol' });
      r.graph.setPolice({ volume, units: [unit], helicopter: rotor ? helicopter : null });
      const sound = rms(r.render(0.5).left.subarray(RATE / 4));
      if (volume === 0) expect(r.graph.ducker.radioGain).toBeCloseTo(1);
      return sound;
    };
    const full = play();
    expect(full).toBeGreaterThan(0.005);
    expect(play(0.25) / full).toBeCloseTo(0.25, 2);
    expect(play(0)).toBeLessThan(1e-6);
    expect(play(0, true)).toBeGreaterThan(0.005);
  });

  it.each(['wail', 'hiLo'] as const)('allows muting and restoring a running %s without changing tones', (siren) => {
    const r = new OfflineRenderer(RATE);
    r.graph.registerModule(new PoliceDsp(RATE, r.graph.samples));
    r.graph.setCar('patrol');
    if (siren === 'wail') r.graph.samples.loadSample({ ...decodeSharedSample('patrol_wail')!, car: 'patrol' });
    const unit = { id: 1, pos: [0, 1.4, -14], vel: [0, 0, 0], siren } as const;
    const play = (volume: number) => {
      r.graph.setPolice({ units: [unit], helicopter: null, volume });
      return r.render(0.6).left;
    };
    expect(rms(play(1))).toBeGreaterThan(0.005);
    const mute = play(0);
    expect(rms(mute.subarray(RATE / 2))).toBeLessThan(1e-5);
    expect(r.graph.samples.activeVoiceCount()).toBe(0);
    expect(rms(play(0.25))).toBeGreaterThan(0.001);
  });

  it('spatialises recorded sirens and helicopter through SpatialProcessor and matches synth loudness within 2 dB', () => {
    const polSamples = ['siren_wail', 'siren_yelp', 'siren_phaser', 'heli_rotor']
      .map(decodeSharedSample)
      .filter((s): s is LoadedSample => s !== null);
    expect(polSamples.length).toBe(4);

    const renderPolice = (withSamples: boolean, state: PoliceAudioState, seconds: number) => {
      const r = new OfflineRenderer(RATE);
      r.graph.registerModule(new PoliceDsp(RATE, r.graph.samples));
      if (withSamples) for (const s of polSamples) r.graph.samples.loadSample(s);
      const base = defaultAudioFrame();
      const fr: AudioFrame = { ...base, camera: { ...base.camera, pos: [0, 2.2, 6] } };
      r.graph.setFrame(fr);
      r.graph.setPolice(state);
      return r.render(seconds, () => undefined);
    };

    // Single wail at 20 m front vs rear
    const frontState: PoliceAudioState = { units: [{ id: 1, pos: [0, 1.4, -14], vel: [0, 0, 0], siren: 'wail' }], helicopter: null };
    const rearState: PoliceAudioState = { units: [{ id: 1, pos: [0, 1.4, 26], vel: [0, 0, 0], siren: 'wail' }], helicopter: null };
    const synthFront = renderPolice(false, frontState, 5.0);
    const smpFront = renderPolice(true, frontState, 5.0);
    const smpRear = renderPolice(true, rearState, 5.0);
    const lSynth1 = integratedLufs(synthFront.left, synthFront.right, RATE);
    const lSmp1 = integratedLufs(smpFront.left, smpFront.right, RATE);
    expect(Math.abs(lSmp1 - lSynth1), `1-siren samples=${lSmp1.toFixed(1)} vs synth=${lSynth1.toFixed(1)}`).toBeLessThanOrEqual(2.0);

    // Front vs rear pinna shelf attenuation (> 3.5 kHz) on recorded siren
    const hiFront = bandEnergy(monoMix(smpFront.left, smpFront.right), 3600, 7000, 24);
    const hiRear = bandEnergy(monoMix(smpRear.left, smpRear.right), 3600, 7000, 24);
    expect(dbfs(hiFront) - dbfs(hiRear), 'recorded siren front vs rear >3.5kHz').toBeGreaterThanOrEqual(2.0);

    // 3 sirens (wail + yelp + wail) loudness match
    const threeState: PoliceAudioState = {
      units: [
        { id: 100, pos: [-3, 1.4, 12], vel: [0, 0, -60], siren: 'wail' },
        { id: 101, pos: [0, 1.4, 27], vel: [0, 0, -60], siren: 'yelp' },
        { id: 102, pos: [3, 1.4, 42], vel: [0, 0, -60], siren: 'wail' },
      ],
      helicopter: null,
    };
    const synth3 = renderPolice(false, threeState, 4.0);
    const smp3 = renderPolice(true, threeState, 4.0);
    expect(
      Math.abs(integratedLufs(smp3.left, smp3.right, RATE) - integratedLufs(synth3.left, synth3.right, RATE)),
      '3-siren samples vs synth LUFS',
    ).toBeLessThanOrEqual(2.0);

    // Overhead helicopter recording loudness match
    const heliState: PoliceAudioState = { units: [], helicopter: { active: true, pos: [8, 34, -20], vel: [0, 0, 0] } };
    const synthH = renderPolice(false, heliState, 3.0);
    const smpH = renderPolice(true, heliState, 3.0);
    expect(
      Math.abs(integratedLufs(smpH.left, smpH.right, RATE) - integratedLufs(synthH.left, synthH.right, RATE)),
      'helicopter samples vs synth LUFS',
    ).toBeLessThanOrEqual(2.0);
  });

  it('helicopter peaks at 18–24 Hz rotor modulation and 1.6–2.2 kHz turbine', () => {
    const renderer = new OfflineRenderer(RATE);
    const police = new PoliceDsp(RATE, renderer.graph.samples);
    renderer.graph.registerModule(police);
    const frame = defaultAudioFrame();
    const state = fromPoliceSound({
      sirens: [],
      helicopter: { x: 8, y: 34, z: -20, vx: 0, vz: 0, rotor: 31 / (Math.PI * 2), sees: true },
    });
    const out = renderer.render(2.2, () => {
      renderer.graph.setPolice(state);
      return frame;
    });
    const mono = monoMix(out.left, out.right, Math.floor(0.25 * RATE));

    // Turbine whine peak in 1.3..2.6 kHz must lie within 1.6..2.2 kHz
    const turbPeak = peakFreqInRange(mono, 1300, 2600, 15);
    expect(turbPeak.freq).toBeGreaterThanOrEqual(1600);
    expect(turbPeak.freq).toBeLessThanOrEqual(2200);

    // Rotor modulation envelope spectrum (sub-band 40..300 Hz rectified envelope downsampled to 200 Hz)
    const envRate = 200;
    const step = Math.floor(RATE / envRate);
    const envLen = Math.floor(mono.length / step);
    const env = new Float32Array(envLen);
    let lp = 0;
    let envMean = 0;
    for (let k = 0; k < envLen; k++) {
      let sum = 0;
      const base = k * step;
      for (let j = 0; j < step; j++) {
        lp = lp * 0.94 + mono[base + j]! * 0.06;
        sum += Math.abs(lp);
      }
      env[k] = sum / step;
      envMean += env[k]!;
    }
    envMean /= envLen;
    for (let k = 0; k < envLen; k++) env[k] = env[k]! - envMean;

    let bestModHz = 10;
    let bestModMag = -1;
    for (let f = 10; f <= 34; f += 0.25) {
      const m = goertzel(env, f, envRate);
      if (m > bestModMag) {
        bestModMag = m;
        bestModHz = f;
      }
    }
    expect(bestModHz).toBeGreaterThanOrEqual(18);
    expect(bestModHz).toBeLessThanOrEqual(24);
  });

  it('spikeHit yields puncture hiss + tyre-flap rate speed/(2πr) ± 5%', () => {
    const speed = 26;
    const radius = carById('gt3').spec.wheelRadius;
    const expectedFlapHz = speed / (2 * Math.PI * radius);

    const renderer = new OfflineRenderer(RATE);
    const chassis = new ChassisDsp(RATE, renderer.graph.samples);
    renderer.graph.registerModule(chassis);
    renderer.graph.setCar('gt3');

    const base = defaultAudioFrame();
    const frame: AudioFrame = {
      ...base,
      engine: { ...base.engine, speed },
      chassis: { ...base.chassis, speed },
    };

    // Compare puncture hiss right after spikeHit vs baseline dry road
    const rClean = new OfflineRenderer(RATE);
    rClean.graph.registerModule(new ChassisDsp(RATE, rClean.graph.samples));
    const cleanOut = rClean.render(0.8, () => frame);

    let fired = false;
    const damagedFrame: AudioFrame = {
      ...frame,
      chassis: { ...frame.chassis, tyreDamaged: true },
    };
    const out = renderer.render(3.2, (t) => {
      if (!fired && t >= 0.2) {
        fired = true;
        renderer.graph.handleEvent({ type: 'spikeHit' });
      }
      // Tyre stays damaged from 0.2 s until 2.5 s, then is repaired (tyreDamaged = false)
      return t >= 0.2 && t < 2.5 ? damagedFrame : frame;
    });

    // Puncture hiss in 2.5-6.5 kHz immediately after spikeHit (0.22..0.75 s)
    const hissWin = monoMix(out.left, out.right, Math.floor(0.22 * RATE), Math.floor(0.75 * RATE));
    const cleanWin = monoMix(cleanOut.left, cleanOut.right, Math.floor(0.22 * RATE), Math.floor(0.75 * RATE));
    const hissDeltaDb = dbfs(bandEnergy(hissWin, 2500, 6500)) - dbfs(bandEnergy(cleanWin, 2500, 6500));
    expect(hissDeltaDb).toBeGreaterThanOrEqual(6.0);

    // Measure tyre-flap modulation rate after hiss decays (1.1..2.4 s)
    const flapSlice = monoMix(out.left, out.right, Math.floor(1.1 * RATE), Math.floor(2.4 * RATE));
    const envRate = 200;
    const step = Math.floor(RATE / envRate);
    const envLen = Math.floor(flapSlice.length / step);
    const env = new Float32Array(envLen);
    let lp = 0;
    let mean = 0;
    for (let k = 0; k < envLen; k++) {
      let sum = 0;
      const b = k * step;
      for (let j = 0; j < step; j++) {
        lp = lp * 0.9 + flapSlice[b + j]! * 0.1;
        sum += Math.abs(lp);
      }
      env[k] = sum / step;
      mean += env[k]!;
    }
    mean /= envLen;
    for (let k = 0; k < envLen; k++) env[k] = env[k]! - mean;

    let bestHz = 5;
    let bestMag = -1;
    for (let f = 6; f <= 20; f += 0.1) {
      const m = goertzel(env, f, envRate);
      if (m > bestMag) {
        bestMag = m;
        bestHz = f;
      }
    }
    expect(bestHz).toBeGreaterThanOrEqual(expectedFlapHz * 0.95);
    expect(bestHz).toBeLessThanOrEqual(expectedFlapHz * 1.05);

    // Once tyreDamaged returns to false (after 2.5 s), periodic tyre-flap modulation at wheel rate stops
    const flapMod = (slice: Float32Array): number => {
      const len = Math.floor(slice.length / step);
      const e = new Float32Array(len);
      let l = 0;
      let avg = 0;
      for (let k = 0; k < len; k++) {
        let sum = 0;
        const b = k * step;
        for (let j = 0; j < step; j++) {
          l = l * 0.9 + slice[b + j]! * 0.1;
          sum += Math.abs(l);
        }
        e[k] = sum / step;
        avg += e[k]!;
      }
      avg /= len;
      for (let k = 0; k < len; k++) e[k] = e[k]! - avg;
      return goertzel(e, expectedFlapHz, envRate);
    };
    const activeFlapWin = monoMix(out.left, out.right, Math.floor(1.8 * RATE), Math.floor(2.3 * RATE));
    const repairedWin = monoMix(out.left, out.right, Math.floor(2.65 * RATE), Math.floor(3.15 * RATE));
    expect(dbfs(flapMod(activeFlapWin)) - dbfs(flapMod(repairedWin))).toBeGreaterThanOrEqual(10.0);
  });

  it('bendAhead tight emits 1 pulse panned ≥ 3 dB, severe emits 2 pulses within 300 ms ≥ 3 dB louder, no event = silence', () => {
    const renderBend = (event: AudioEvent | null): { left: Float32Array; right: Float32Array } => {
      const renderer = new OfflineRenderer(RATE);
      const events = new EventsDsp(RATE, renderer.graph.samples);
      renderer.graph.registerModule(events);
      let sent = false;
      return renderer.render(0.7, (t) => {
        if (event && !sent && t >= 0.05) {
          sent = true;
          renderer.graph.handleEvent(event);
        }
        return defaultAudioFrame();
      });
    };

    // 1. No event = complete silence
    const silent = renderBend(null);
    expect(rms(silent.left)).toBeLessThan(1e-6);
    expect(rms(silent.right)).toBeLessThan(1e-6);

    // 2. Tight left & tight right: 1 pulse panned >= 3 dB toward direction
    const tightL = renderBend({ type: 'bendAhead', grade: 'tight', direction: -1, distance: 110 });
    const tightR = renderBend({ type: 'bendAhead', grade: 'tight', direction: 1, distance: 110 });
    expect(dbfs(rms(tightL.left)) - dbfs(rms(tightL.right))).toBeGreaterThanOrEqual(3.0);
    expect(dbfs(rms(tightR.right)) - dbfs(rms(tightR.left))).toBeGreaterThanOrEqual(3.0);

    // 3. Severe right: 2 distinct pulses within 300 ms, panned right >= 3 dB, and >= 3 dB louder than tight
    const severeR = renderBend({ type: 'bendAhead', grade: 'severe', direction: 1, distance: 90 });
    expect(dbfs(rms(severeR.right)) - dbfs(rms(severeR.left))).toBeGreaterThanOrEqual(3.0);

    const tightMono = monoMix(tightR.left, tightR.right, Math.floor(0.05 * RATE), Math.floor(0.45 * RATE));
    const severeMono = monoMix(severeR.left, severeR.right, Math.floor(0.05 * RATE), Math.floor(0.45 * RATE));
    expect(dbfs(rms(severeMono)) - dbfs(rms(tightMono))).toBeGreaterThanOrEqual(3.0);

    const countPulses = (sig: Float32Array): number[] => {
      const hop = Math.round(0.005 * RATE);
      const win = Math.round(0.015 * RATE);
      const env: number[] = [];
      for (let p = 0; p + win <= sig.length; p += hop) env.push(rms(sig.subarray(p, p + win)));
      const maxE = Math.max(...env);
      const hi = maxE * 0.35;
      const lo = maxE * 0.12;
      const onsets: number[] = [];
      let armed = true;
      for (let i = 0; i < env.length; i++) {
        if (armed && env[i]! >= hi) {
          onsets.push((i * hop) / RATE);
          armed = false;
        } else if (!armed && env[i]! <= lo) {
          armed = true;
        }
      }
      return onsets;
    };

    const tightOnsets = countPulses(tightMono);
    const severeOnsets = countPulses(severeMono);
    expect(tightOnsets.length).toBe(1);
    expect(severeOnsets.length).toBe(2);
    expect(severeOnsets[1]! - severeOnsets[0]!).toBeLessThanOrEqual(0.3);
    expect(severeOnsets[1]! - severeOnsets[0]!).toBeGreaterThanOrEqual(0.08);
  });

  it('heavy crash RMS is ≥ 2x light bump and peak stays ≤ 0.891', () => {
    const renderCrash = (event: AudioEvent): { left: Float32Array; right: Float32Array } => {
      const renderer = new OfflineRenderer(RATE);
      const env = new EnvDsp(RATE, renderer.graph.samples);
      renderer.graph.registerModule(env);
      let sent = false;
      return renderer.render(0.8, (t) => {
        if (!sent && t >= 0.05) {
          sent = true;
          renderer.graph.handleEvent(event);
        }
        return defaultAudioFrame();
      });
    };

    const light = renderCrash({ type: 'vehicleCrash', speed: 5, heavy: false, glass: false });
    const heavy = renderCrash({ type: 'vehicleCrash', speed: 26, heavy: true, glass: true });
    const barrier = renderCrash({ type: 'barrierImpact', speed: 20, side: -1 });

    // Measure impact window (0.05..0.55 s) without ambient floor bias by checking EventsDsp directly too
    const renderEventsOnly = (event: AudioEvent): { left: Float32Array; right: Float32Array } => {
      const renderer = new OfflineRenderer(RATE);
      renderer.graph.registerModule(new EventsDsp(RATE, renderer.graph.samples));
      let sent = false;
      return renderer.render(0.7, (t) => {
        if (!sent && t >= 0.05) {
          sent = true;
          renderer.graph.handleEvent(event);
        }
        return defaultAudioFrame();
      });
    };
    const lightE = renderEventsOnly({ type: 'vehicleCrash', speed: 5, heavy: false, glass: false });
    const heavyE = renderEventsOnly({ type: 'vehicleCrash', speed: 26, heavy: true, glass: true });
    const rLight = rms(monoMix(lightE.left, lightE.right, Math.floor(0.05 * RATE), Math.floor(0.55 * RATE)));
    const rHeavy = rms(monoMix(heavyE.left, heavyE.right, Math.floor(0.05 * RATE), Math.floor(0.55 * RATE)));

    expect(rHeavy).toBeGreaterThanOrEqual(rLight * 2.0);
    expect(peak(heavy.left)).toBeLessThanOrEqual(0.891);
    expect(peak(heavy.right)).toBeLessThanOrEqual(0.891);
    expect(peak(light.left)).toBeLessThanOrEqual(0.891);
    expect(peak(barrier.left)).toBeLessThanOrEqual(0.891);
    // Barrier hit on left side should pan left
    const barE = renderEventsOnly({ type: 'barrierImpact', speed: 18, side: -1 });
    expect(dbfs(rms(barE.left)) - dbfs(rms(barE.right))).toBeGreaterThanOrEqual(2.5);
  });

  it('triggers all game, pursuit, speedTrap, race, score, whoosh, and UI cues cleanly and ducks radio on severe bend', () => {
    const renderer = new OfflineRenderer(RATE);
    const events = new EventsDsp(RATE, renderer.graph.samples);
    const traffic = new TrafficDsp(RATE, renderer.graph.samples);
    renderer.graph.registerModule(events);
    renderer.graph.registerModule(traffic);

    // Verify every single AudioEvent cue produces finite audible output
    const cues: AudioEvent[] = [
      { type: 'speedTrap', record: false },
      { type: 'speedTrap', record: true },
      { type: 'race', cue: 'beep' },
      { type: 'race', cue: 'go' },
      { type: 'race', cue: 'win' },
      { type: 'race', cue: 'lose' },
      { type: 'pursuit', cue: 'wanted', level: 3 },
      { type: 'pursuit', cue: 'escaped' },
      { type: 'pursuit', cue: 'busted' },
      { type: 'score', cue: 'nearMiss' },
      { type: 'score', cue: 'achievement' },
      { type: 'ui', cue: 'hover' },
      { type: 'ui', cue: 'click' },
      { type: 'ui', cue: 'paint' },
      { type: 'ui', cue: 'carStart' },
      { type: 'ui', cue: 'photoShutter' },
      { type: 'whoosh', strength: 0.85, pan: -0.6 },
    ];

    for (const cue of cues) {
      const r = new OfflineRenderer(RATE);
      r.graph.registerModule(new EventsDsp(RATE, r.graph.samples));
      r.graph.registerModule(new TrafficDsp(RATE, r.graph.samples));
      let sent = false;
      const out = r.render(0.5, (t) => {
        if (!sent && t >= 0.02) {
          sent = true;
          r.graph.handleEvent(cue);
        }
        return defaultAudioFrame();
      });
      const m = monoMix(out.left, out.right);
      expect(rms(m), `cue ${JSON.stringify(cue)} was silent`).toBeGreaterThan(0.002);
      expect(peak(out.left)).toBeLessThanOrEqual(0.891);
      expect(peak(out.right)).toBeLessThanOrEqual(0.891);
    }

    // Verify severe bendAhead ducks RadioBus via SoundGraph's SidechainDucker
    const total = Math.ceil(0.8 * RATE);
    const radioL = new Float32Array(total);
    const radioR = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const v = Math.sin((2 * Math.PI * 300 * i) / RATE) * 0.2;
      radioL[i] = v;
      radioR[i] = v;
    }
    const rDuck = new OfflineRenderer(RATE);
    rDuck.graph.registerModule(new EventsDsp(RATE, rDuck.graph.samples));
    let duckSent = false;
    let minRadioGain = 1;
    rDuck.render(
      0.7,
      (t) => {
        if (!duckSent && t >= 0.2) {
          duckSent = true;
          rDuck.graph.handleEvent({ type: 'bendAhead', grade: 'severe', direction: 1, distance: 80 });
        }
        if (t >= 0.2 && rDuck.graph.ducker.radioGain < minRadioGain) {
          minRadioGain = rDuck.graph.ducker.radioGain;
        }
        return defaultAudioFrame();
      },
      radioL,
      radioR,
    );
    // Design target: severe bendAhead ducks RadioBus by -6 dB (±0.5 dB -> gain <= 0.53 / <= -5.5 dB)
    expect(20 * Math.log10(minRadioGain)).toBeLessThanOrEqual(-5.5);
    expect(20 * Math.log10(minRadioGain)).toBeGreaterThanOrEqual(-6.5);
  });

  it('blends real shared traffic/police/crash/UI .m4a samples cleanly and runs zero-alloc steady-state', async () => {
    const graph = new SoundGraph(RATE, 128);
    const traffic = new TrafficDsp(RATE, graph.samples);
    const police = new PoliceDsp(RATE, graph.samples);
    const events = new EventsDsp(RATE, graph.samples);
    graph.registerModule(traffic);
    graph.registerModule(police);
    graph.registerModule(events);

    for (const id of [
      'siren_wail', 'siren_yelp', 'heli_rotor', 'horn_car', 'horn_truck',
      'crash_light', 'crash_heavy_1', 'barrier_hit', 'glass_shatter',
      'ui_click', 'paint_spray', 'photo_shutter',
    ]) {
      const smp = decodeSharedSample(id);
      if (smp) graph.samples.loadSample(smp);
    }

    const frame = defaultAudioFrame();
    const voices: TrafficAudioVoice[] = [
      { id: 1, kind: 'four', pos: [4, 1.3, -14], vel: [0, 0, -22], speed: 22, accel: 0.2, horn: false, airBrake: false },
      { id: 2, kind: 'truck', pos: [-5, 2.2, -25], vel: [0, 0, 20], speed: 20, accel: 0, horn: false, airBrake: false },
      { id: 3, kind: 'bike', pos: [3, 1.1, -18], vel: [0, 0, -30], speed: 30, accel: 1, horn: false, airBrake: false },
      { id: 4, kind: 'bus', pos: [-4, 2.0, -35], vel: [0, 0, 18], speed: 18, accel: 0, horn: false, airBrake: false },
    ];
    const polState: PoliceAudioState = {
      units: [
        { id: 101, pos: [-3, 1.4, 18], vel: [0, 0, -28], siren: 'wail' },
        { id: 102, pos: [4, 1.4, -22], vel: [0, 0, -32], siren: 'yelp' },
      ],
      helicopter: { active: true, pos: [12, 34, -28], vel: [0, 0, -25] },
    };

    const outL = new Float32Array(128);
    const outR = new Float32Array(128);
    graph.setFrame(frame);
    graph.setTraffic(voices);
    graph.setPolice(polState);
    graph.handleEvent({ type: 'vehicleCrash', speed: 20, heavy: true, glass: true });
    graph.handleEvent({ type: 'ui', cue: 'photoShutter' });

    // Warmup JIT past loop crossfades (~6.7 s)
    for (let i = 0; i < 2500; i++) graph.render(outL, outR);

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
    const sampleQuanta = 3000;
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

    expect(bytesPerQ, `steady alloc sites: ${top}`).toBeLessThan(10);
    expect(gcCount).toBeLessThanOrEqual(1);
    for (let i = 0; i < 128; i++) {
      expect(Number.isFinite(outL[i]!)).toBe(true);
      expect(Number.isFinite(outR[i]!)).toBe(true);
      expect(Math.abs(outL[i]!)).toBeLessThanOrEqual(0.892);
      expect(Math.abs(outR[i]!)).toBeLessThanOrEqual(0.892);
    }
    expect(traffic.hasSubnormalState()).toBe(false);
    expect(police.hasSubnormalState()).toBe(false);
    expect(events.hasSubnormalState()).toBe(false);
  });
});
