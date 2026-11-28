#!/usr/bin/env node
/**
 * Approved audio sample pipeline for Coastline:
 * - Downloads missing raw recordings from approved no-account sources into assets-raw/audio/ (untouched).
 * - Trims, normalises, builds seamless 40 ms overlap-add loops, encodes to 48 kHz AAC-LC .m4a.
 * - Verifies post-decode loop seams (<= -50 dBFS), sha256 hashes, and disk/RAM budgets.
 * - Emits public/assets/audio/manifest.json.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RAW_DIR = path.join(ROOT, 'assets-raw/audio');
const OUT_DIR = path.join(ROOT, 'public/assets/audio');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');
const USER_AGENT = 'CoastlineAudioPipeline/1.0 (https://github.com/coastline-game)';

const DISK_BUDGET_BYTES = 30_000_000;
const SINGLE_FILE_MAX_BYTES = 26_214_400;
const SHARED_DECODED_CAP = 32_000_000;
const CAR_DECODED_CAP = 16_000_000;
const ACTIVE_DECODED_CAP = 48_000_000;
const LOOP_SEAM_MAX_DBFS = -50;
const CROSSFADE_SEC = 0.04;
const RATE = 48_000;

const WM = 'https://commons.wikimedia.org/wiki/';
const WM_DL = 'https://upload.wikimedia.org/wikipedia/commons/';
const OGA = 'https://opengameart.org/content/';
const OGA_DL = 'https://opengameart.org/sites/default/files/';

/** Approved, licence-verified source recordings kept untouched in assets-raw/audio/. */
const SOURCES = {
  'wm_dbs_v12.opus': {
    author: 'QuickSilver Sound Architects (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Aston_Martin_DBS_Superleggera_-_engine_and_exhaust_sound_(YouTube_UmWT8g7eE4o).opus`,
    downloadUrl: `${WM_DL}e/e1/Aston_Martin_DBS_Superleggera_-_engine_and_exhaust_sound_%28YouTube_UmWT8g7eE4o%29.opus`,
  },
  'wm_amg_gt.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Mercedes-Benz_AMG_GT_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_7gjJqa_xtV0).opus`,
    downloadUrl: `${WM_DL}9/9e/Mercedes-Benz_AMG_GT_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_7gjJqa_xtV0%29.opus`,
  },
  'wm_mclaren_765lt_fi.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:McLaren_765LT_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_oBSbWk46miI).opus`,
    downloadUrl: `${WM_DL}1/10/McLaren_765LT_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_oBSbWk46miI%29.opus`,
  },
  'wm_jaguar_fpace_v6.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Jaguar_F-Pace_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_I1VO4DT94gg).opus`,
    downloadUrl: `${WM_DL}f/fd/Jaguar_F-Pace_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_I1VO4DT94gg%29.opus`,
  },
  'wm_sierra_turbo.opus': {
    author: 'hggi.car (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Ford_Sierra_RS_Cosworth_(tuned,_about_600_hp)_-_engine_and_exhaust_sound_(YouTube_7e3q50wwmNE).opus`,
    downloadUrl: `${WM_DL}1/1c/Ford_Sierra_RS_Cosworth_%28tuned%2C_about_600_hp%29_-_engine_and_exhaust_sound_%28YouTube_7e3q50wwmNE%29.opus`,
  },
  'wm_whelen_siren.ogg': {
    author: 'Heggyhomolit',
    licence: 'CC0',
    sourceUrl: `${WM}File:Whelen.ogg`,
    downloadUrl: `${WM_DL}6/64/Whelen.ogg`,
  },
  'wm_car_horn.wav': {
    author: '15HPanska_Ruttner_Jan',
    licence: 'CC0',
    sourceUrl: `${WM}File:Car_Horn.wav`,
    downloadUrl: `${WM_DL}3/3c/Car_Horn.wav`,
  },
  'wm_train_horn_k5la.ogg': {
    author: 'WeenyBeany',
    licence: 'CC-BY-4.0',
    sourceUrl: `${WM}File:Sound_of_American_Train_Horn_Nathan_Airchime_K5LA.ogg`,
    downloadUrl: `${WM_DL}b/b7/Sound_of_American_Train_Horn_Nathan_Airchime_K5LA.ogg`,
  },
  'wm_foghorn_eb.ogg': {
    author: 'Elwood P. Dowd',
    licence: 'CC0',
    sourceUrl: `${WM}File:Original_foghorn_at_East_Brother_Island_Lighthouse.ogg`,
    downloadUrl: `${WM_DL}e/e5/Original_foghorn_at_East_Brother_Island_Lighthouse.ogg`,
  },
  'wm_ocean_beach.ogg': {
    author: 'Jarrod stanley',
    licence: 'CC0',
    sourceUrl: `${WM}File:Ocean_Waves_on_a_Tropical_Beach.ogg`,
    downloadUrl: `${WM_DL}9/9e/Ocean_Waves_on_a_Tropical_Beach.ogg`,
  },
  'wm_thunder_nosf.wav': {
    author: 'Richard Humphries',
    licence: 'CC-BY-4.0',
    sourceUrl: `${WM}File:Nosferatu_thunderclap_-_Richard_Humphries.wav`,
    downloadUrl: `${WM_DL}8/88/Nosferatu_thunderclap_-_Richard_Humphries.wav`,
  },
  'wm_thunder_rbh.ogg': {
    author: 'RHumphries',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Rhumphries_-_rbh-thunder-storm.ogg`,
    downloadUrl: `${WM_DL}9/97/Rhumphries_-_rbh-thunder-storm.ogg`,
  },
  'wm_gull_herring.mp3': {
    author: 'Sonothèque ADVL',
    licence: 'CC0',
    sourceUrl: `${WM}File:XC707075_-_European_Herring_Gull_-_Larus_argentatus.mp3`,
    downloadUrl: `${WM_DL}c/c8/XC707075_-_European_Herring_Gull_-_Larus_argentatus.mp3`,
  },
  'wm_glass_gs1.wav': {
    author: 'Gravity Sound',
    licence: 'CC-BY-4.0',
    sourceUrl: `${WM}File:Glass_breaking_(Gravity_Sound).wav`,
    downloadUrl: `${WM_DL}2/25/Glass_breaking_%28Gravity_Sound%29.wav`,
  },
  'wm_spray.ogg': {
    author: 'ezwa',
    licence: 'PD',
    sourceUrl: `${WM}File:Deodorant_spray_short.ogg`,
    downloadUrl: `${WM_DL}a/ad/Deodorant_spray_short.ogg`,
  },
  'oga_tires_squeal.wav': {
    author: 'audible-edge (Tom Haigh)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${OGA}car-tire-squeal-skid-loop`,
    downloadUrl: `${OGA_DL}tires_squal_loop.wav`,
  },
  'oga_water_splash.zip': {
    author: 'rubberduck',
    licence: 'CC0',
    sourceUrl: `${OGA}40-cc0-water-splash-slime-sfx`,
    downloadUrl: `${OGA_DL}water-splash-slime-sfx.zip`,
  },
  'oga_wind1.wav': {
    author: 'Luke.RUSTLTD',
    licence: 'CC0',
    sourceUrl: `${OGA}wind1`,
    downloadUrl: `${OGA_DL}wind1.wav`,
  },
  'oga_crash.ogg': {
    author: 'qubodup',
    licence: 'CC0',
    sourceUrl: `${OGA}crash-collision`,
    downloadUrl: `${OGA_DL}qubodup-crash.ogg`,
  },
  'oga_breaking_75.zip': {
    author: 'rubberduck',
    licence: 'CC0',
    sourceUrl: `${OGA}75-cc0-breaking-falling-hit-sfx`,
    downloadUrl: `${OGA_DL}sfx_breaking_and_falling.zip`,
  },
  'oga_glass_break.wav': {
    author: 'Till Behrend',
    licence: 'CC0',
    sourceUrl: `${OGA}glass-break`,
    downloadUrl: `${OGA_DL}glass_breaking.wav`,
  },
  'oga_heli_0.ogg': {
    author: 'WuxiaScrub',
    licence: 'CC0',
    sourceUrl: `${OGA}helicopter-sfx`,
    downloadUrl: `${OGA_DL}heli_0.ogg`,
  },
  'oga_wave_01.flac': {
    author: 'jasinski',
    licence: 'CC0',
    sourceUrl: `${OGA}beach-ocean-waves`,
    downloadUrl: `${OGA_DL}wave_01_cc0-18363__jasinski__alkaibeach.flac`,
  },
  'oga_wave_02.flac': {
    author: 'jasinski',
    licence: 'CC0',
    sourceUrl: `${OGA}beach-ocean-waves`,
    downloadUrl: `${OGA_DL}wave_02_cc0-18363__jasinski__alkaibeach.flac`,
  },
  'oga_gull_1.wav': {
    author: 'Rango Mango',
    licence: 'CC0',
    sourceUrl: `${OGA}solo-seagull-sound-effects`,
    downloadUrl: `${OGA_DL}Seagull%20Ambient%201.wav`,
  },
  'oga_gull_2.wav': {
    author: 'Rango Mango',
    licence: 'CC0',
    sourceUrl: `${OGA}solo-seagull-sound-effects`,
    downloadUrl: `${OGA_DL}Seagull%20Ambient%202.wav`,
  },
  'oga_rain_ogg.zip': {
    author: 'Ylmir',
    licence: 'CC0',
    sourceUrl: `${OGA}rain-loopable`,
    downloadUrl: `${OGA_DL}Rain%20OGG.zip`,
  },
  'oga_crickets.mp3': {
    author: 'Wolfgang_',
    licence: 'CC0',
    sourceUrl: `${OGA}crickets-ambient-noise-loopable`,
    downloadUrl: `${OGA_DL}crickets_1.mp3`,
  },
  'oga_ui_wav.zip': {
    author: 'Robin Lamb',
    licence: 'CC0',
    sourceUrl: `${OGA}ui-sound-effects-button-clicks-user-feedback-notifications`,
    downloadUrl: `${OGA_DL}ui_wav.zip`,
  },
  'oga_camera.ogg': {
    author: 'themightyglider',
    licence: 'CC0',
    sourceUrl: `${OGA}camera`,
    downloadUrl: `${OGA_DL}photo.ogg`,
  },
};

const carLoop = (id, car, rpm, load, source, start, duration) => ({
  id,
  outPath: `cars/${id}.m4a`,
  source,
  start,
  duration,
  sampleRate: RATE,
  channels: 1,
  bitrate: '128k',
  loop: true,
  car,
  rpm,
  load,
});

const mono = (id, source, start, duration, loop = false, zipMember) => ({
  id,
  outPath: `shared/${id}.m4a`,
  source,
  ...(zipMember ? { zipMember } : {}),
  start,
  duration,
  sampleRate: RATE,
  channels: 1,
  bitrate: '128k',
  loop,
});

const stereo = (id, source, start, duration, loop = false, zipMember) => ({
  id,
  outPath: `shared/${id}.m4a`,
  source,
  ...(zipMember ? { zipMember } : {}),
  start,
  duration,
  sampleRate: RATE,
  channels: 2,
  bitrate: '192k',
  loop,
});

/** Curated, auditioned output assets encoded to 48 kHz AAC-LC .m4a. */
const ASSETS = [
  // Per-car engine packs (loaded lazily ONLY for activeCar)
  carLoop('vanquish_on_1', 'vanquish', 850, 'on', 'wm_dbs_v12.opus', 23.2, 2.2),
  carLoop('vanquish_on_2', 'vanquish', 2200, 'on', 'wm_dbs_v12.opus', 68.8, 2.4),
  carLoop('vanquish_off_2', 'vanquish', 1900, 'off', 'wm_dbs_v12.opus', 176.5, 2.4),
  carLoop('gt3_on_1', 'gt3', 1050, 'on', 'wm_amg_gt.opus', 20.5, 2.8),
  carLoop('gt3_off_1', 'gt3', 1100, 'off', 'wm_amg_gt.opus', 71.6, 2.0),
  carLoop('765lt_on_1', '765lt', 950, 'on', 'wm_mclaren_765lt_fi.opus', 11.2, 3.0),

  // Shared engine FX
  mono('start_v8', 'wm_amg_gt.opus', 3.5, 2.5),
  mono('shift_dct', 'wm_mclaren_765lt_fi.opus', 42.1, 1.1),
  mono('backfire_1', 'wm_mclaren_765lt_fi.opus', 21.2, 1.5),
  mono('backfire_2', 'wm_jaguar_fpace_v6.opus', 15.2, 1.4),
  mono('backfire_3', 'wm_jaguar_fpace_v6.opus', 26.5, 1.4),
  mono('wastegate_flutter', 'wm_sierra_turbo.opus', 6.0, 1.7),

  // Tyres, road & chassis
  mono('tyre_squeal', 'oga_tires_squeal.wav', 0.05, 2.7, true),
  mono('puddle_splash', 'oga_water_splash.zip', 0, 1.6, false, 'splash_01.ogg'),
  mono('wind_ext', 'oga_wind1.wav', 8.0, 6.5, true),

  // Crashes & damage
  mono('crash_light', 'oga_crash.ogg', 0, 0.58),
  mono('barrier_hit', 'oga_breaking_75.zip', 0, 1.2, false, 'bfh1_metal_hit_01.ogg'),
  mono('crash_heavy_1', 'oga_breaking_75.zip', 0, 1.4, false, 'bfh1_metal_hit_02.ogg'),
  mono('glass_shatter', 'oga_glass_break.wav', 0, 1.3),
  mono('glass_crack', 'wm_glass_gs1.wav', 0, 1.4),

  // Traffic & police
  mono('siren_wail', 'wm_whelen_siren.ogg', 0.15, 4.5, true),
  mono('siren_yelp', 'wm_whelen_siren.ogg', 5.35, 2.75, true),
  mono('siren_phaser', 'wm_whelen_siren.ogg', 8.65, 1.2, true),
  mono('heli_rotor', 'oga_heli_0.ogg', 4.0, 6.0, true),
  mono('horn_car', 'wm_car_horn.wav', 0.05, 0.9),
  mono('horn_truck', 'wm_train_horn_k5la.ogg', 0.2, 2.0),

  // Weather, coast & town
  stereo('surf_bed', 'wm_ocean_beach.ogg', 30.0, 8.0, true),
  stereo('wave_break_1', 'oga_wave_01.flac', 0, 4.0),
  stereo('wave_break_2', 'oga_wave_02.flac', 0, 2.5),
  mono('gulls_1', 'oga_gull_1.wav', 0, 3.8),
  mono('gulls_2', 'oga_gull_2.wav', 0, 1.5),
  mono('gulls_3', 'wm_gull_herring.mp3', 0.4, 3.6),
  stereo('rain_ext', 'oga_rain_ogg.zip', 0.5, 7.5, true, '1.ogg'),
  stereo('rain_int', 'oga_rain_ogg.zip', 0.5, 7.5, true, '2.ogg'),
  stereo('thunder_1', 'wm_thunder_nosf.wav', 0.2, 7.8),
  stereo('thunder_2', 'wm_thunder_rbh.ogg', 4.5, 6.8),
  mono('foghorn', 'wm_foghorn_eb.ogg', 0, 4.8),
  stereo('night_crickets', 'oga_crickets.mp3', 1.0, 7.5, true),

  // Warnings, modes & UI
  mono('ui_click', 'oga_ui_wav.zip', 0, 0.3, false, 'ui_wav/click_1.wav'),
  mono('ui_hover', 'oga_ui_wav.zip', 0, 0.25, false, 'ui_wav/click_2.wav'),
  mono('paint_spray', 'wm_spray.ogg', 0, 1.4),
  mono('photo_shutter', 'oga_camera.ogg', 0, 0.85),
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureRawSources() {
  mkdirSync(RAW_DIR, { recursive: true });
  for (const [fname, meta] of Object.entries(SOURCES)) {
    const dest = path.join(RAW_DIR, fname);
    if (existsSync(dest) && statSync(dest).size > 0) continue;
    const res = await fetch(meta.downloadUrl, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`Failed to fetch ${fname}: HTTP ${res.status}`);
    writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    console.log(`downloaded ${fname}`);
    await sleep(1200);
  }
}

function decodeToFloat32(inputPath, startSec, durationSec, sampleRate, channels) {
  const args = ['-v', 'error'];
  if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-i', inputPath);
  if (durationSec > 0) args.push('-t', String(durationSec));
  args.push(
    '-af',
    'highpass=f=22',
    '-f',
    'f32le',
    '-acodec',
    'pcm_f32le',
    '-ar',
    String(sampleRate),
    '-ac',
    String(channels),
    'pipe:1',
  );
  const buf = execFileSync('ffmpeg', args, { maxBuffer: 64 * 1024 * 1024 });
  const frames = Math.floor(buf.byteLength / (4 * channels));
  const left = new Float32Array(frames);
  const right = channels === 2 ? new Float32Array(frames) : null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (channels === 1) {
    for (let i = 0; i < frames; i++) left[i] = view.getFloat32(i * 4, true);
  } else {
    for (let i = 0; i < frames; i++) {
      left[i] = view.getFloat32(i * 8, true);
      right[i] = view.getFloat32(i * 8 + 4, true);
    }
  }
  return { left, right, frames };
}

function normalizeAndRemoveDc(left, right, targetPeak = 0.84) {
  const channels = right ? [left, right] : [left];
  let maxAbs = 0;
  for (const ch of channels) {
    let mean = 0;
    for (let i = 0; i < ch.length; i++) mean += ch[i];
    mean /= Math.max(1, ch.length);
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i] - mean;
      ch[i] = v;
      const a = Math.abs(v);
      if (a > maxAbs) maxAbs = a;
    }
  }
  if (maxAbs > 1e-6) {
    const scale = targetPeak / maxAbs;
    for (const ch of channels) {
      for (let i = 0; i < ch.length; i++) ch[i] *= scale;
    }
  }
}

function buildSeamlessLoop(left, right, sampleRate) {
  const xfade = Math.min(Math.round(CROSSFADE_SEC * sampleRate), Math.floor(left.length * 0.25));
  const loopLen = Math.max(xfade * 4, left.length - xfade);
  const channels = right ? [left, right] : [left];
  const looped = channels.map((ch) => {
    const out = new Float32Array(loopLen);
    for (let i = 0; i < loopLen; i++) out[i] = ch[i];
    for (let i = 0; i < xfade; i++) {
      const fadeIn = 0.5 - 0.5 * Math.cos((Math.PI * i) / xfade);
      out[i] = ch[i] * fadeIn + ch[loopLen + i] * (1 - fadeIn);
    }
    return out;
  });

  // Pad with wrapped audio so AAC MDCT priming stays continuous across the loop boundary
  const leadIn = Math.max(xfade + 512, 2400);
  const leadOut = 2048;
  const totalLen = leadIn + loopLen + leadOut;
  const padded = looped.map((ch) => {
    const out = new Float32Array(totalLen);
    for (let i = 0; i < totalLen; i++) {
      out[i] = ch[(((i - leadIn) % loopLen) + loopLen) % loopLen];
    }
    return out;
  });

  return { left: padded[0], right: padded[1] ?? null, loopStartHint: leadIn, loopLen, xfade };
}

function applyOneShotFades(left, right, sampleRate) {
  const fadeIn = Math.min(Math.round(0.002 * sampleRate), Math.floor(left.length * 0.1));
  const fadeOut = Math.min(Math.round(0.025 * sampleRate), Math.floor(left.length * 0.2));
  for (const ch of right ? [left, right] : [left]) {
    for (let i = 0; i < fadeIn; i++) ch[i] *= i / Math.max(1, fadeIn);
    for (let i = 0; i < fadeOut; i++) ch[ch.length - 1 - i] *= i / Math.max(1, fadeOut);
  }
}

function encodeFloat32ToM4a(left, right, sampleRate, bitrate, outPath) {
  const channels = right ? 2 : 1;
  const interleaved = Buffer.allocUnsafe(left.length * channels * 4);
  const view = new DataView(interleaved.buffer, interleaved.byteOffset, interleaved.byteLength);
  if (channels === 1) {
    for (let i = 0; i < left.length; i++) view.setFloat32(i * 4, left[i], true);
  } else {
    for (let i = 0; i < left.length; i++) {
      view.setFloat32(i * 8, left[i], true);
      view.setFloat32(i * 8 + 4, right[i], true);
    }
  }
  mkdirSync(path.dirname(outPath), { recursive: true });
  execFileSync(
    'ffmpeg',
    [
      '-y', '-v', 'error', '-f', 'f32le', '-ar', String(sampleRate), '-ac', String(channels),
      '-i', 'pipe:0', '-c:a', 'aac', '-b:a', bitrate, '-movflags', '+faststart', outPath,
    ],
    { input: interleaved, maxBuffer: 64 * 1024 * 1024 },
  );
}

function decodeM4aInt16(filePath, sampleRate, channels) {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v', 'error', '-i', filePath, '-f', 's16le', '-acodec', 'pcm_s16le',
      '-ar', String(sampleRate), '-ac', String(channels), 'pipe:1',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const frames = Math.floor(raw.byteLength / (2 * channels));
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const left = new Int16Array(frames);
  const right = channels === 2 ? new Int16Array(frames) : null;
  if (channels === 1) {
    for (let i = 0; i < frames; i++) left[i] = view.getInt16(i * 2, true);
  } else {
    for (let i = 0; i < frames; i++) {
      left[i] = view.getInt16(i * 4, true);
      right[i] = view.getInt16(i * 4 + 2, true);
    }
  }
  return { left, right, frames };
}

const dbfsFromInt16Diff = (diff) => 20 * Math.log10(Math.max(Math.abs(diff) / 32768, 1e-12));

function refinePostDecodeLoop(pcm, loopStartHint, loopLen, xfade) {
  const { left, right, frames } = pcm;
  const minStart = Math.max(xfade, Math.min(loopStartHint, frames - loopLen - 128));
  const maxStart = Math.min(frames - loopLen - 64, loopStartHint + 512);
  let bestStart = Math.max(xfade, Math.min(loopStartHint, frames - 64));
  let bestEnd = Math.min(frames - 2, bestStart + loopLen);
  let bestErr = Infinity;

  for (let s = Math.max(xfade, minStart - 256); s <= maxStart; s += 1) {
    const baseEnd = s + loopLen;
    if (baseEnd >= frames - 2) break;
    const dL = Math.abs(left[baseEnd - 1] - left[s]);
    const dR = right ? Math.abs(right[baseEnd - 1] - right[s]) : 0;
    const slopeL = Math.abs((left[baseEnd - 1] - left[baseEnd - 2]) - (left[s + 1] - left[s]));
    const err = Math.max(dL, dR) + slopeL * 0.25;
    if (err < bestErr) {
      bestErr = err;
      bestStart = s;
      bestEnd = baseEnd;
      if (Math.max(dL, dR) <= 4) break;
    }
  }

  let seamDb = Math.max(
    dbfsFromInt16Diff(left[bestEnd - 1] - left[bestStart]),
    right ? dbfsFromInt16Diff(right[bestEnd - 1] - right[bestStart]) : -120,
  );
  if (seamDb > LOOP_SEAM_MAX_DBFS) {
    for (let s = Math.max(xfade, minStart - 256); s <= maxStart; s += 2) {
      for (let delta = -48; delta <= 48; delta++) {
        const e = s + loopLen + delta;
        if (e <= s + xfade * 2 || e >= frames - 2) continue;
        const d = Math.max(
          Math.abs(left[e - 1] - left[s]),
          right ? Math.abs(right[e - 1] - right[s]) : 0,
        );
        const db = dbfsFromInt16Diff(d);
        if (db < seamDb) {
          seamDb = db;
          bestStart = s;
          bestEnd = e;
        }
      }
      if (seamDb <= -65) break;
    }
  }

  return { loopStart: bestStart, loopEnd: bestEnd, seamDb };
}

async function build() {
  await ensureRawSources();
  rmSync(path.join(OUT_DIR, 'cars'), { recursive: true, force: true });
  rmSync(path.join(OUT_DIR, 'shared'), { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  const tmpDir = path.join(os.tmpdir(), `coastline-audio-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });

  const entries = [];
  let totalBytes = 0;
  let sharedDecodedBytes = 0;
  const carDecoded = new Map();

  try {
    for (const asset of ASSETS) {
      const srcMeta = SOURCES[asset.source];
      if (!srcMeta) throw new Error(`Unknown source ${asset.source} for ${asset.id}`);
      const rawPath = path.join(RAW_DIR, asset.source);
      let inputPath = rawPath;

      if (asset.zipMember) {
        const memberOut = path.join(tmpDir, asset.zipMember);
        if (!existsSync(memberOut)) {
          execFileSync('unzip', ['-qo', rawPath, asset.zipMember, '-d', tmpDir]);
        }
        inputPath = memberOut;
      }

      const decoded = decodeToFloat32(
        inputPath,
        asset.start ?? 0,
        (asset.duration ?? 0) + (asset.loop ? CROSSFADE_SEC : 0),
        asset.sampleRate,
        asset.channels,
      );
      normalizeAndRemoveDc(decoded.left, decoded.right, 0.84);

      const outFull = path.join(OUT_DIR, asset.outPath);
      let loopStartHint = 0;
      let loopLen = 0;
      let xfade = 0;

      if (asset.loop) {
        const looped = buildSeamlessLoop(decoded.left, decoded.right, asset.sampleRate);
        loopStartHint = looped.loopStartHint;
        loopLen = looped.loopLen;
        xfade = looped.xfade;
        encodeFloat32ToM4a(looped.left, looped.right, asset.sampleRate, asset.bitrate, outFull);
      } else {
        applyOneShotFades(decoded.left, decoded.right, asset.sampleRate);
        encodeFloat32ToM4a(decoded.left, decoded.right, asset.sampleRate, asset.bitrate, outFull);
      }

      const fileBuf = readFileSync(outFull);
      const bytes = fileBuf.byteLength;
      if (bytes >= SINGLE_FILE_MAX_BYTES) {
        throw new Error(`${asset.id} exceeds 25 MiB single-file limit (${bytes} bytes)`);
      }
      const sha256 = createHash('sha256').update(fileBuf).digest('hex');

      const postPcm = decodeM4aInt16(outFull, asset.sampleRate, asset.channels);
      const decodedBytes =
        postPcm.left.byteLength + (postPcm.right ? postPcm.right.byteLength : 0);

      let loopStart = 0;
      let loopEnd = 0;
      let crossfadeSamples;
      let seamNote = 'one-shot';

      if (asset.loop) {
        const refined = refinePostDecodeLoop(postPcm, loopStartHint, loopLen, xfade);
        if (refined.seamDb > LOOP_SEAM_MAX_DBFS) {
          throw new Error(
            `${asset.id} loop seam ${refined.seamDb.toFixed(1)} dBFS exceeds ${LOOP_SEAM_MAX_DBFS} dBFS`,
          );
        }
        loopStart = refined.loopStart;
        loopEnd = refined.loopEnd;
        crossfadeSamples = xfade;
        seamNote = `loop seam ${refined.seamDb.toFixed(1)} dBFS`;
      }

      totalBytes += bytes;
      if (asset.car) {
        carDecoded.set(asset.car, (carDecoded.get(asset.car) ?? 0) + decodedBytes);
      } else {
        sharedDecodedBytes += decodedBytes;
      }

      entries.push({
        id: asset.id,
        path: asset.outPath,
        sampleRate: asset.sampleRate,
        channels: asset.channels,
        bytes,
        decodedBytes,
        sha256,
        author: srcMeta.author,
        sourceUrl: srcMeta.sourceUrl,
        licence: srcMeta.licence,
        loopStart,
        loopEnd,
        ...(crossfadeSamples !== undefined ? { crossfadeSamples } : {}),
        ...(asset.car !== undefined ? { car: asset.car } : {}),
        ...(asset.rpm !== undefined ? { rpm: asset.rpm } : {}),
        ...(asset.load !== undefined ? { load: asset.load } : {}),
      });

      console.log(
        `built ${asset.id.padEnd(20)} ${(bytes / 1024).toFixed(1).padStart(6)} KB | PCM ${(decodedBytes / 1024).toFixed(0).padStart(5)} KB | ${seamNote}`,
      );
    }

    let maxCarDecoded = 0;
    for (const [car, bytes] of carDecoded.entries()) {
      if (bytes > CAR_DECODED_CAP) throw new Error(`Car ${car} PCM ${bytes} > ${CAR_DECODED_CAP}`);
      if (bytes > maxCarDecoded) maxCarDecoded = bytes;
    }
    if (totalBytes > DISK_BUDGET_BYTES) {
      throw new Error(`Total disk ${totalBytes} > ${DISK_BUDGET_BYTES}`);
    }
    if (sharedDecodedBytes > SHARED_DECODED_CAP) {
      throw new Error(`Shared PCM ${sharedDecodedBytes} > ${SHARED_DECODED_CAP}`);
    }
    if (sharedDecodedBytes + maxCarDecoded > ACTIVE_DECODED_CAP) {
      throw new Error(`Active PCM ${sharedDecodedBytes + maxCarDecoded} > ${ACTIVE_DECODED_CAP}`);
    }

    writeFileSync(
      MANIFEST_PATH,
      `${JSON.stringify({ version: 1, totalBytes, entries }, null, 2)}\n`,
      'utf8',
    );
    console.log(
      `\nWrote ${MANIFEST_PATH}: ${entries.length} entries, ${(totalBytes / 1_000_000).toFixed(2)} MB disk, ${(sharedDecodedBytes / 1_000_000).toFixed(2)} MB shared PCM, ${(maxCarDecoded / 1_000_000).toFixed(2)} MB max car PCM`,
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

await build();
