#!/usr/bin/env node
/**
 * Approved audio sample pipeline for Coastline:
 * - Verifies/downloads raw recordings from approved no-account sources into assets-raw/audio/
 *   using pinned sha256 hashes and atomic writes.
 * - Trims, normalises, selects loop periods by crossfade-window correlation, builds 40 ms
 *   overlap-add loops, encodes to 48 kHz AAC-LC .m4a, and verifies post-decode seams with
 *   the signal-relative biased-LPC + multi-scale DC metric (<= -50 dBFS).
 * - Stages outputs in an mkdtemp directory and replaces public/assets/audio only on full success.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RAW_DIR = path.join(ROOT, 'assets-raw/audio');
const OUT_DIR = path.join(ROOT, 'public/assets/audio');
// Wikimedia answers 429 to a bare tool name; its UA policy wants a URL or contact.
const USER_AGENT = 'CoastlineAudioPipeline/1.0 (https://coastline.n3el.dev)';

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

const LIC_URLS = {
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  PD: 'https://creativecommons.org/publicdomain/mark/1.0/',
  'CC-BY-3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
};

/** Approved, own-work/verified sources with real fetched URLs and pinned raw sha256 checksums. */
const SOURCES = {
  'wm_dbs_v12.opus': {
    author: 'QuickSilver Sound Architects (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Aston_Martin_DBS_Superleggera_-_engine_and_exhaust_sound_(YouTube_UmWT8g7eE4o).opus`,
    downloadUrl: `${WM_DL}3/34/Aston_Martin_DBS_Superleggera_-_engine_and_exhaust_sound_%28YouTube_UmWT8g7eE4o%29.opus`,
    sha256: '81e292493b0903b6e0cbb56dba7680b9631a97ca0e7b6c2bb7485a79945b3660',
  },
  'wm_amg_gt.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Mercedes-Benz_AMG_GT_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_7gjJqa_xtV0).opus`,
    downloadUrl: `${WM_DL}3/35/Mercedes-Benz_AMG_GT_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_7gjJqa_xtV0%29.opus`,
    sha256: '384c9f7db0021bfd7c5aa9a9f784c2e2f98eeebf1dd36d24fc7009f6f14d07c2',
  },
  'wm_mclaren_765lt_fi.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:McLaren_765LT_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_oBSbWk46miI).opus`,
    downloadUrl: `${WM_DL}5/59/McLaren_765LT_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_oBSbWk46miI%29.opus`,
    sha256: '6c58b5d2fe6a76b5c78bb7f5cc79083f986c82ebb2530fa971034f5eff2ef72b',
    notes: 'Recorded from a McLaren 720S with 765LT conversion kit and Fi Exhaust downpipes',
  },
  'wm_mclaren_p1_alfisti.opus': {
    author: 'Alfisti J (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:McLaren_P1_-_engine_and_exhaust_sound_(YouTube_M1xuT1ue10c).opus`,
    downloadUrl: `${WM_DL}6/63/McLaren_P1_-_engine_and_exhaust_sound_%28YouTube_M1xuT1ue10c%29.opus`,
    sha256: '824ded5b6a64a1266fb1b2188d6ae7cfda8dadd871dd70e1eba499d56d7c88cf',
  },
  'wm_laferrari.opus': {
    author: 'Erwin Lindsen (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Ferrari_LaFerrari_-_engine_and_exhaust_sound_(YouTube_miX50gTQndk).opus`,
    downloadUrl: `${WM_DL}9/96/Ferrari_LaFerrari_-_engine_and_exhaust_sound_%28YouTube_miX50gTQndk%29.opus`,
    sha256: '1372f6a31d3824e74f731d65c599f4fbbe0f78f128e95d0c90eae59fe1a800cb',
  },
  'wm_mclaren_720s_novitec.opus': {
    author: 'Supercars67 (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:McLaren_720S_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_XfgP-gX7KNg).opus`,
    downloadUrl: `${WM_DL}1/1a/McLaren_720S_with_Novitec_exhaust_-_engine_and_exhaust_sound_%28YouTube_XfgP-gX7KNg%29.opus`,
    sha256: '156d7fc39aea2e6d8b9e73ed1ff1dde9397d449b046fa81a265d15e36255d286',
    notes: 'Stand-in recording (no licensed W1 or Czinger 21C recording exists): McLaren 720S twin-turbo flat-plane V8 with Novitec exhaust',
  },
  'wm_gt3_992_fi.opus': {
    author: 'CARSMANIA (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Porsche_911_GT3_(992)_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_-ZK8A1PT-4k).opus`,
    downloadUrl: `${WM_DL}3/33/Porsche_911_GT3_%28992%29_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_-ZK8A1PT-4k%29.opus`,
    sha256: '8e6b1754f9e0f86f7d8f1d6398e572af01da27e3037d028ff6f6fb36e75bbe62',
    notes: 'Porsche 911 GT3 (992) with Fi Exhaust: the 4.0 L flat six at idle',
  },
  'wm_gt3rs_supercars67.opus': {
    author: 'Supercars67 (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Porsche_911_GT3_RS_-_engine_and_exhaust_sound_(YouTube_1t2wz1iLHJ4).opus`,
    downloadUrl: `${WM_DL}1/10/Porsche_911_GT3_RS_-_engine_and_exhaust_sound_%28YouTube_1t2wz1iLHJ4%29.opus`,
    sha256: '43030e53d90a2adc2185092df0bc3f90dd206a99055b19b3bb17a658e3eb3cf0',
  },
  'wm_gt3rs_newcars.opus': {
    author: 'NEW CARS 2015 Official (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Porsche_911_GT3_RS_-_engine_and_exhaust_sound_(YouTube_hpwTF8TXcaA).opus`,
    downloadUrl: `${WM_DL}0/0b/Porsche_911_GT3_RS_-_engine_and_exhaust_sound_%28YouTube_hpwTF8TXcaA%29.opus`,
    sha256: 'ce85b0451ad8925d0d48142c752c516d725bee30e9a3f4d59e1c0baf9a406042',
  },
  'wm_296_novitec_idle.opus': {
    author: 'Culture Of Car Knowledge (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_wbhuP--sHwY).opus`,
    downloadUrl: `${WM_DL}8/8e/Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_%28YouTube_wbhuP--sHwY%29.opus`,
    sha256: '0b69b7514e850abcb15fe86b1fced77c92c16818ede2d7a75dcd5212da200d97',
    notes: 'Road-going 296 GTB (same 120-degree V6 family) standing in for the 296 GT3',
  },
  'wm_296_novitec_drive.opus': {
    author: 'Culture Of Car Knowledge (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_E68xSpza1Xg).opus`,
    downloadUrl: `${WM_DL}0/0b/Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_%28YouTube_E68xSpza1Xg%29.opus`,
    sha256: '4a48e5c7ae23d907eed28f5270e16f52d23b72e31e58b3b57300a1aef29535c0',
    notes: 'Road-going 296 GTB (same 120-degree V6 family) standing in for the 296 GT3',
  },
  'wm_296_novitec_revs.opus': {
    author: 'Culture Of Car Knowledge (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_(YouTube_7E_ruEcRw9s).opus`,
    downloadUrl: `${WM_DL}e/eb/Ferrari_296_GTB_with_Novitec_exhaust_-_engine_and_exhaust_sound_%28YouTube_7E_ruEcRw9s%29.opus`,
    sha256: '27c184976375a305558e96eebcc4c5adc742fb05fab3eaa070374be3afa342eb',
    notes: 'Road-going 296 GTB (same 120-degree V6 family) standing in for the 296 GT3',
  },
  'wm_mc20_fi.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Maserati_MC20_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_VFvpl_PCvc8).opus`,
    downloadUrl: `${WM_DL}f/fd/Maserati_MC20_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_VFvpl_PCvc8%29.opus`,
    sha256: '5f3857b71a64c7ddb24024ae5709b7ba855bc8c2a558c2f9bf8bb502ff59feda',
    notes: 'Maserati MC20 90-degree twin-turbo V6, standing in for the RB19 (no CC0/CC-BY recording of a hybrid F1 car was found)',
  },
  'wm_m4comp.opus': {
    author: 'LA VLOGS (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:BMW_M4_Competition_-_engine_and_exhaust_sound_(YouTube_cURoZmhp53c).opus`,
    downloadUrl: `${WM_DL}2/25/BMW_M4_Competition_-_engine_and_exhaust_sound_%28YouTube_cURoZmhp53c%29.opus`,
    sha256: 'd83da2bcfc1b8fe3b61db8e7de476d57ff1f37a287a08ab4e49739e9592c4511',
    notes: 'BMW S58 twin-turbo straight-six, the road relative of the M4 GT3 engine (no CC0/CC-BY recording of the GT3 car was found)',
  },
  'wm_m3_fi.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:BMW_M3_Competition_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_kUIorGHpeVg).opus`,
    downloadUrl: `${WM_DL}1/1d/BMW_M3_Competition_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_kUIorGHpeVg%29.opus`,
    sha256: 'd6d7a786949091b1c6bd74975b2517d3b838fec1e9a5453442c0633d062d387d',
    notes: 'BMW S58 twin-turbo straight-six with a sports exhaust',
  },
  'wm_jaguar_fpace_v6.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Jaguar_F-Pace_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_I1VO4DT94gg).opus`,
    downloadUrl: `${WM_DL}6/6a/Jaguar_F-Pace_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_I1VO4DT94gg%29.opus`,
    sha256: 'ddf35080c7cb0e6660f4c4e16ecfcd39f15527db0227b5207e0f59abd5130095',
  },
  'wm_durango_srt.opus': {
    author: 'DrivingTheNation (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Dodge_Durango_-_engine_and_exhaust_sound_(YouTube_9rL59MNOHIg).opus`,
    downloadUrl: `${WM_DL}9/91/Dodge_Durango_-_engine_and_exhaust_sound_%28YouTube_9rL59MNOHIg%29.opus`,
    sha256: 'f6a3db4a5335fa33bb7abe0d7a58f591bd1d52c0bf068b984931d05b8e376735',
    notes: 'Dodge Durango SRT 392 on track, a larger Hemi V8 standing in for the patrol sedan. Low-pass filtered at 540 Hz to reduce wind and tyre noise.',
    lowpass: 540,
  },
  'wm_aventador_svj.opus': {
    author: 'FiExhaust (YouTube)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Lamborghini_Aventador_SVJ_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_NCbywZoYDKE).opus`,
    downloadUrl: `${WM_DL}c/c5/Lamborghini_Aventador_SVJ_with_Fi_Exhaust_-_engine_and_exhaust_sound_%28YouTube_NCbywZoYDKE%29.opus`,
    sha256: 'e5353227c48e117b3404fec1176d45d7e2f0dc0aaa0b9c5d5040ed82140218d2',
    notes: 'Aventador SVJ 6.5 L V12 with Fi Exhaust standing in for the Revuelto',
  },
  'fs_whelen_wail.mp3': {
    author: 'Jefflix',
    licence: 'CC0',
    sourceUrl: 'https://freesound.org/people/Jefflix/sounds/157867/',
    downloadUrl: 'https://cdn.freesound.org/previews/157/157867_2859370-hq.mp3',
    sha256: '004ed5a25bb4522ff63ebc312254db11640fd3b29a05e36e6f29b52af4764caf',
  },
  'fs_whelen_yelp.mp3': {
    author: 'Jefflix',
    licence: 'CC0',
    sourceUrl: 'https://freesound.org/people/Jefflix/sounds/157866/',
    downloadUrl: 'https://cdn.freesound.org/previews/157/157866_2859370-hq.mp3',
    sha256: '64b7c532055b476338a87c17f388b8a75fb62471c01b27a94ea1b5add30d95ff',
  },
  'fs_whelen_piercer.mp3': {
    author: 'Jefflix',
    licence: 'CC0',
    sourceUrl: 'https://freesound.org/people/Jefflix/sounds/157868/',
    downloadUrl: 'https://cdn.freesound.org/previews/157/157868_2859370-hq.mp3',
    sha256: 'ae1348be8d65c5fbf067b93f8e69d6be92cfa395c56b20baa94ea4e9c4b60183',
  },
  'wm_whelen_siren.ogg': {
    author: 'Heggyhomolit',
    licence: 'CC0',
    sourceUrl: `${WM}File:Whelen.ogg`,
    downloadUrl: `${WM_DL}b/b2/Whelen.ogg`,
    sha256: '3262ec3727d7847313238c12ea1a6db550f09219d1c0540bbb49af3e091fa433',
  },
  'wm_car_horn.wav': {
    author: '15HPanska_Ruttner_Jan',
    licence: 'CC0',
    sourceUrl: `${WM}File:Car_Horn.wav`,
    downloadUrl: `${WM_DL}8/8c/Car_Horn.wav`,
    sha256: 'f44a161267e00c374ea6670292e70491e18f7c49a9448fc3a96960525adcfeb6',
  },
  'wm_train_horn_k5la.ogg': {
    author: 'WeenyBeany',
    licence: 'CC-BY-4.0',
    sourceUrl: `${WM}File:Sound_of_American_Train_Horn_Nathan_Airchime_K5LA.ogg`,
    downloadUrl: `${WM_DL}a/ab/Sound_of_American_Train_Horn_Nathan_Airchime_K5LA.ogg`,
    sha256: '09070f924d21e11b8278896d4ebd9ab9038f7545350a605b49ed759044bbb5e7',
    notes: 'Synthesized Nathan Airchime K5LA air horn',
  },
  'wm_foghorn_eb.ogg': {
    author: 'Elwood P. Dowd',
    licence: 'CC0',
    sourceUrl: `${WM}File:Original_foghorn_at_East_Brother_Island_Lighthouse.ogg`,
    downloadUrl: `${WM_DL}1/14/Original_foghorn_at_East_Brother_Island_Lighthouse.ogg`,
    sha256: '7cd6c6495f7925a609a3d23d9748aa379d8251d1165a8bec8f870ad55e9ad702',
  },
  'wm_pebble_beach.ogg': {
    author: 'earthcalling',
    licence: 'PD',
    sourceUrl: `${WM}File:On_a_pebble_beach.ogg`,
    downloadUrl: `${WM_DL}7/73/On_a_pebble_beach.ogg`,
    sha256: '4e506141b9a285d03debdb8e0fbc9c1e30aaa29f82f8b2f368f70d5491a636b6',
  },
  'wm_thunder_nosf.wav': {
    author: 'Richard Humphries',
    licence: 'CC-BY-4.0',
    sourceUrl: `${WM}File:Nosferatu_thunderclap_-_Richard_Humphries.wav`,
    downloadUrl: `${WM_DL}a/ac/Nosferatu_thunderclap_-_Richard_Humphries.wav`,
    sha256: '338c2d76c445740343e3dd99429ce9850260bac20a079ab0aee8625fd911cb0a',
  },
  'wm_thunder_rbh.ogg': {
    author: 'RHumphries',
    licence: 'CC-BY-3.0',
    sourceUrl: `${WM}File:Rhumphries_-_rbh-thunder-storm.ogg`,
    downloadUrl: `${WM_DL}a/ab/Rhumphries_-_rbh-thunder-storm.ogg`,
    sha256: '40df6d0abe5fd270fd036091817077076c0b42458b8afb3780b24de4799f12d7',
  },
  'wm_gull_1.ogg': {
    author: 'avphillips',
    licence: 'PD',
    sourceUrl: `${WM}File:Gull_1.ogg`,
    downloadUrl: `${WM_DL}4/43/Gull_1.ogg`,
    sha256: 'a1fb43d87b82defea6d4ccc70380431ac65f3ae98b4acbffc01478b81539b140',
  },
  'wm_gull_herring.mp3': {
    author: 'Sonothèque ADVL',
    licence: 'CC0',
    sourceUrl: `${WM}File:XC707075_-_European_Herring_Gull_-_Larus_argentatus.mp3`,
    downloadUrl: `${WM_DL}5/5c/XC707075_-_European_Herring_Gull_-_Larus_argentatus.mp3`,
    sha256: 'ae6efd68b13693c81b875720af6783eea5281a6606d27c67673d420424d59fea',
  },
  'wm_glass_gs1.wav': {
    author: 'Gravity Sound',
    licence: 'CC-BY-4.0',
    sourceUrl: `${WM}File:Glass_breaking_(Gravity_Sound).wav`,
    downloadUrl: `${WM_DL}a/af/Glass_breaking_%28Gravity_Sound%29.wav`,
    sha256: '9aaaaea0df692ee618cd7af0e5d7d202d02fcd46d465689a082cf3617ceb80ce',
  },
  'wm_spray.ogg': {
    author: 'ezwa',
    licence: 'PD',
    sourceUrl: `${WM}File:Deodorant_spray_short.ogg`,
    downloadUrl: `${WM_DL}e/ee/Deodorant_spray_short.ogg`,
    sha256: '2102fa689aba54e61cb7c7b5c6bf2cc1aada2de95a63452419f4cc9aaf4adc14',
  },
  'oga_tires_squeal.wav': {
    author: 'audible-edge (Tom Haigh)',
    licence: 'CC-BY-3.0',
    sourceUrl: `${OGA}car-tire-squeal-skid-loop`,
    downloadUrl: `${OGA_DL}tires_squal_loop.wav`,
    sha256: '2b341cfa20987388fcca9fd91d8be5056cb6c6c54abc2a97846c2be5e5a4f604',
  },
  'oga_water_splash.zip': {
    author: 'rubberduck',
    licence: 'CC0',
    sourceUrl: `${OGA}40-cc0-water-splash-slime-sfx`,
    downloadUrl: `${OGA_DL}water-splash-slime-sfx.zip`,
    sha256: '7cd39abb49d4362a37ba18dc0e454c7dc1d08029d4e5b683149046bc237b2eba',
  },
  'oga_wind1.wav': {
    author: 'Luke.RUSTLTD',
    licence: 'CC0',
    sourceUrl: `${OGA}wind1`,
    downloadUrl: `${OGA_DL}wind1.wav`,
    sha256: 'a2856f794fbf77e05f8241dc4adeade7f62fa21c3c9dc49f7725b6c6218060c3',
    notes: 'PureData synthesized wind',
  },
  'oga_crash.ogg': {
    author: 'qubodup',
    licence: 'CC0',
    sourceUrl: `${OGA}crash-collision`,
    downloadUrl: `${OGA_DL}qubodup-crash.ogg`,
    sha256: 'e468ee00a6c94313cf4efcf347b5f4e51e98e629608be277a8f58feb5e2267ff',
  },
  'oga_breaking_75.zip': {
    author: 'rubberduck',
    licence: 'CC0',
    sourceUrl: `${OGA}75-cc0-breaking-falling-hit-sfx`,
    downloadUrl: `${OGA_DL}sfx_breaking_and_falling.zip`,
    sha256: 'e6ee04d91c5f4d30cfda1260d2c9d1faf96fda36319287215fbd07bcb1a80451',
  },
  'oga_glass_break.wav': {
    author: 'Till Behrend',
    licence: 'CC0',
    sourceUrl: `${OGA}glass-break`,
    downloadUrl: `${OGA_DL}glass_breaking.wav`,
    sha256: '37d29069c885afe3f7ca639293fa679fb6511a6a1e54316f0e403e4493f502b3',
  },
  'oga_heli_0.ogg': {
    author: 'WuxiaScrub',
    licence: 'CC0',
    sourceUrl: `${OGA}helicopter-sfx`,
    downloadUrl: `${OGA_DL}heli_0.ogg`,
    sha256: '39c574ce2c95b456863481b93873d6576b60acda6771d050168f1600529f0a24',
  },
  'oga_wave_01.flac': {
    author: 'jasinski',
    licence: 'CC0',
    sourceUrl: `${OGA}beach-ocean-waves`,
    downloadUrl: `${OGA_DL}wave_01_cc0-18363__jasinski__alkaibeach.flac`,
    sha256: 'fcfca178eca2eac536e8c2a4ed5cf8096e44c921acd587047b3d9f1d7845435c',
  },
  'oga_wave_02.flac': {
    author: 'jasinski',
    licence: 'CC0',
    sourceUrl: `${OGA}beach-ocean-waves`,
    downloadUrl: `${OGA_DL}wave_02_cc0-18363__jasinski__alkaibeach.flac`,
    sha256: '53b5c28c0edc36f049e77e65f2cf8a86135103328c44c1507c416e6469d18096',
  },
  'oga_rain_ogg.zip': {
    author: 'Ylmir',
    licence: 'CC0',
    sourceUrl: `${OGA}rain-loopable`,
    downloadUrl: `${OGA_DL}Rain%20OGG.zip`,
    sha256: 'e68f3e1c77493cf43bec84cebff5043bff6be9ce16d59b24caa988cd460aa75b',
  },
  'oga_crickets.mp3': {
    author: 'Wolfgang_',
    licence: 'CC0',
    sourceUrl: `${OGA}crickets-ambient-noise-loopable`,
    downloadUrl: `${OGA_DL}crickets_1.mp3`,
    sha256: '5b5bd1f744087888c5623543c3ff80be9c2ce106093993e7c8a8492b0280b2c0',
  },
  'oga_ui_wav.zip': {
    author: 'Robin Lamb',
    licence: 'CC0',
    sourceUrl: `${OGA}ui-sound-effects-button-clicks-user-feedback-notifications`,
    downloadUrl: `${OGA_DL}ui_wav.zip`,
    sha256: '8e4e23dd4ec501776dab1428c5f1e405b5065e296518feb04816f2892d163053',
  },
  'oga_camera.ogg': {
    author: 'themightyglider',
    licence: 'CC0',
    sourceUrl: `${OGA}camera`,
    downloadUrl: `${OGA_DL}photo.ogg`,
    sha256: '029dfcb981fdf375fb0ae4657962b3d470e1a073932c3d3aefb15d3d9ba38670',
  },
};

const carLoop = (id, car, rpm, load, source, start, duration) => ({
  id, outPath: `cars/${id}.m4a`, source, start, duration,
  sampleRate: RATE, channels: 1, bitrate: '128k', loop: true, car, rpm, load,
});
const mono = (id, source, start, duration, loop = false, zipMember) => ({
  id, outPath: `shared/${id}.m4a`, source, ...(zipMember ? { zipMember } : {}),
  start, duration, sampleRate: RATE, channels: 1, bitrate: '128k', loop,
});
const stereo = (id, source, start, duration, loop = false, zipMember, xfadeSec) => ({
  id, outPath: `shared/${id}.m4a`, source, ...(zipMember ? { zipMember } : {}),
  start, duration, sampleRate: RATE, channels: 2, bitrate: loop ? '256k' : '192k', loop,
  ...(xfadeSec ? { xfadeSec } : {}),
});

/** Curated, auditioned output assets (engine loops strictly steady within +-1.5% & labelled from measured f0). */
const ASSETS = [
  // Direct-miked siren loops load with the player's cruiser, before the ambient sounds.
  { ...mono('patrol_wail', 'fs_whelen_wail.mp3', 5.11, 4.74, true), car: 'patrol', outPath: 'cars/patrol_wail.m4a' },
  { ...mono('patrol_yelp', 'fs_whelen_yelp.mp3', 2.24, 3.68, true), car: 'patrol', outPath: 'cars/patrol_yelp.m4a' },
  { ...mono('patrol_phaser', 'fs_whelen_piercer.mp3', 3.0, 1.72, true), car: 'patrol', outPath: 'cars/patrol_phaser.m4a' },
  // Per-car steady-RPM engine packs
  carLoop('vanquish_on_1', 'vanquish', 1340, 'on', 'wm_dbs_v12.opus', 110.6, 1.9),
  carLoop('vanquish_off_1', 'vanquish', 1390, 'off', 'wm_dbs_v12.opus', 198.2, 1.5),
  carLoop('gt3_on_1', 'gt3', 2010, 'on', 'wm_amg_gt.opus', 71.6, 2.0),
  carLoop('765lt_on_1', '765lt', 692, 'on', 'wm_mclaren_765lt_fi.opus', 10.6, 2.8),
  carLoop('765lt_off_1', '765lt', 842, 'off', 'wm_mclaren_765lt_fi.opus', 26.8, 1.5),
  // rpm = firing-peak Hz * 60 / pulses-per-rev (V8: 4, V12: 6), read off a 65k-point spectrum of each window
  carLoop('p1_on_1', 'p1', 2430, 'on', 'wm_mclaren_p1_alfisti.opus', 61.6, 2.0),
  carLoop('laferrari_on_1', 'laferrari', 2140, 'on', 'wm_laferrari.opus', 61.8, 1.1),
  carLoop('w1_on_1', 'w1', 2115, 'on', 'wm_mclaren_720s_novitec.opus', 116.4, 1.6),
  carLoop('w1_on_2', 'w1', 5040, 'on', 'wm_mclaren_720s_novitec.opus', 103.7, 1.6),
  carLoop('czinger_on_1', 'czinger', 4430, 'on', 'wm_mclaren_720s_novitec.opus', 23.1, 1.4),
  // Flat six and 120-degree V6 both fire three times a rev: rpm = firing-peak Hz * 20
  carLoop('gt3rs_on_1', 'gt3rs', 926, 'on', 'wm_gt3_992_fi.opus', 64.0, 1.1),
  carLoop('gt3rs_on_2', 'gt3rs', 5065, 'on', 'wm_gt3rs_newcars.opus', 41.2, 1.4),
  carLoop('gt3rs_on_3', 'gt3rs', 6233, 'on', 'wm_gt3rs_supercars67.opus', 32.25, 1.0),
  carLoop('f296_on_1', 'f296', 1030, 'on', 'wm_296_novitec_idle.opus', 26.0, 1.6),
  carLoop('f296_on_2', 'f296', 3290, 'on', 'wm_296_novitec_revs.opus', 13.5, 0.5),
  carLoop('f296_on_3', 'f296', 5830, 'on', 'wm_296_novitec_drive.opus', 16.8, 0.5),
  // Stand-ins for the RB19: road-going V6s, which fire three times a rev like its 1.6 L
  carLoop('rb19_on_1', 'rb19', 3670, 'on', 'wm_mc20_fi.opus', 17.9, 0.5),
  carLoop('rb19_on_2', 'rb19', 6770, 'on', 'wm_296_novitec_drive.opus', 1.9, 0.4),
  carLoop('m4gt3_on_1', 'm4gt3', 1160, 'on', 'wm_m4comp.opus', 4.1, 0.7),
  carLoop('m4gt3_on_2', 'm4gt3', 3060, 'on', 'wm_m4comp.opus', 22.0, 0.6),
  carLoop('m4gt3_on_3', 'm4gt3', 4680, 'on', 'wm_m3_fi.opus', 35.45, 0.45),
  carLoop('720s_on_1', '720s', 2110, 'on', 'wm_mclaren_720s_novitec.opus', 116.547, 0.92),
  carLoop('720s_on_2', '720s', 5550, 'on', 'wm_mclaren_720s_novitec.opus', 12.0, 0.52),
  carLoop('revuelto_on_1', 'revuelto', 940, 'on', 'wm_aventador_svj.opus', 131.6, 1.2),
  carLoop('revuelto_on_2', 'revuelto', 2240, 'on', 'wm_aventador_svj.opus', 148.76, 0.25),
  // Firing frequencies near 180 and 340 Hz. The upper band has a stronger third crank order at 255 Hz.
  carLoop('patrol_on_1', 'patrol', 2700, 'on', 'wm_durango_srt.opus', 181.24, 0.46),
  carLoop('patrol_on_2', 'patrol', 5090, 'on', 'wm_durango_srt.opus', 216.95, 1.1),

  // Shared engine FX
  mono('start_v8', 'wm_amg_gt.opus', 3.5, 2.5),
  mono('shift_dct', 'wm_mclaren_765lt_fi.opus', 42.1, 1.1),
  mono('backfire_1', 'wm_mclaren_765lt_fi.opus', 21.2, 1.5),
  mono('backfire_2', 'wm_jaguar_fpace_v6.opus', 15.2, 1.4),
  mono('backfire_3', 'wm_jaguar_fpace_v6.opus', 26.5, 1.4),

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
  stereo('surf_bed', 'wm_pebble_beach.ogg', 28.0, 8.5, true, undefined, 0.25),
  stereo('wave_break_1', 'oga_wave_01.flac', 0, 4.0),
  stereo('wave_break_2', 'oga_wave_02.flac', 0, 2.5),
  mono('gulls_1', 'wm_gull_1.ogg', 0.2, 4.5),
  mono('gulls_2', 'wm_gull_herring.mp3', 0.4, 3.6),
  stereo('rain_ext', 'oga_rain_ogg.zip', 0.5, 7.5, true, '1.ogg'),
  stereo('rain_int', 'oga_rain_ogg.zip', 0.5, 7.5, true, '2.ogg'),
  stereo('thunder_1', 'wm_thunder_nosf.wav', 0.2, 7.8),
  stereo('thunder_2', 'wm_thunder_rbh.ogg', 4.5, 6.8),
  mono('foghorn', 'wm_foghorn_eb.ogg', 0, 4.8),
  stereo('night_crickets', 'oga_crickets.mp3', 1.0, 7.5, true, undefined, 0.15),

  // Warnings, modes & UI
  mono('ui_click', 'oga_ui_wav.zip', 0, 0.3, false, 'ui_wav/click_1.wav'),
  mono('ui_hover', 'oga_ui_wav.zip', 0, 0.25, false, 'ui_wav/click_2.wav'),
  mono('paint_spray', 'wm_spray.ogg', 0, 1.4),
  mono('photo_shutter', 'oga_camera.ogg', 0, 0.85),
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

async function ensureRawSources() {
  mkdirSync(RAW_DIR, { recursive: true });
  for (const [fname, meta] of Object.entries(SOURCES)) {
    const dest = path.join(RAW_DIR, fname);
    if (existsSync(dest) && statSync(dest).size > 0) {
      const actual = sha256Hex(readFileSync(dest));
      if (actual !== meta.sha256) {
        throw new Error(`Cached raw file ${fname} sha256 mismatch: ${actual} !== ${meta.sha256}`);
      }
      continue;
    }
    const res = await fetch(meta.downloadUrl, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`Failed to fetch ${fname}: HTTP ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    const actual = sha256Hex(data);
    if (actual !== meta.sha256) {
      throw new Error(`Downloaded ${fname} sha256 mismatch: ${actual} !== ${meta.sha256}`);
    }
    const tmpDest = `${dest}.${process.pid}.tmp`;
    try {
      writeFileSync(tmpDest, data);
      renameSync(tmpDest, dest);
    } catch (err) {
      if (existsSync(tmpDest)) unlinkSync(tmpDest);
      throw err;
    }
    console.log(`downloaded ${fname}`);
    await sleep(1500);
  }
}

function decodeToFloat32(inputPath, startSec, durationSec, sampleRate, channels, lowpass) {
  const args = ['-v', 'error'];
  if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-i', inputPath);
  if (durationSec > 0) args.push('-t', String(durationSec));
  const filter = lowpass ? `highpass=f=22,lowpass=f=${lowpass}` : 'highpass=f=22';
  args.push('-af', filter, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', String(sampleRate), '-ac', String(channels), 'pipe:1');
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
    for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= scale;
  }
}

/** Energy-matched normalized cross-correlation of [0..winLen) vs [offset..offset+winLen). */
function windowCorrelation(left, right, offset, winLen, stride = 1) {
  let num = 0, e1 = 0, e2 = 0;
  for (let i = 0; i < winLen; i += stride) {
    const aL = left[i], bL = left[offset + i];
    num += aL * bL; e1 += aL * aL; e2 += bL * bL;
    if (right) {
      const aR = right[i], bR = right[offset + i];
      num += aR * bR; e1 += aR * aR; e2 += bR * bR;
    }
  }
  const corr = num / Math.sqrt(Math.max(e1 * e2, 1e-18));
  const envPenalty = 0.25 * Math.abs(Math.log(Math.max(e2, 1e-12) / Math.max(e1, 1e-12)));
  return { corr, score: corr - envPenalty };
}

/**
 * Choose loop length by maximizing energy-matched cross-correlation over the crossfade
 * overlap window, then build a Hann overlap-add loop with wrapped AAC priming padding.
 */
function buildSeamlessLoop(left, right, sampleRate, xfadeSec = CROSSFADE_SEC, skipLens = []) {
  const xfade = Math.min(Math.round(xfadeSec * sampleRate), Math.floor(left.length * 0.2));
  const maxLoop = left.length - xfade;
  const searchSec = left.length > sampleRate * 4 ? 0.5 : 0.2;
  const searchSpan = Math.min(Math.round(searchSec * sampleRate), Math.floor(maxLoop * 0.25));
  const minLoop = Math.max(xfade * 4, maxLoop - searchSpan);

  // Coarse search (stride 4) collecting local correlation maxima
  const candidates = [];
  for (let L = minLoop; L <= maxLoop; L += 4) {
    const r = windowCorrelation(left, right, L, xfade, 4);
    candidates.push({ L, score: r.score, corr: r.corr });
  }
  candidates.sort((a, b) => b.score - a.score);

  const buildAt = (L0) => {
    const lo = Math.max(minLoop, L0 - 16);
    const hi = Math.min(maxLoop, L0 + 16);
    let bestLen = L0, bestScore = -1e9, bestCorr = -2;
    for (let L = lo; L <= hi; L++) {
      const r = windowCorrelation(left, right, L, xfade, 1);
      if (r.score > bestScore) { bestScore = r.score; bestCorr = r.corr; bestLen = L; }
    }
    const channels = right ? [left, right] : [left];
    const looped = channels.map((ch) => {
      const out = new Float32Array(bestLen);
      for (let i = 0; i < bestLen; i++) out[i] = ch[i];
      for (let i = 0; i < xfade; i++) {
        const fadeIn = 0.5 - 0.5 * Math.cos((Math.PI * i) / xfade);
        out[i] = ch[i] * fadeIn + ch[bestLen + i] * (1 - fadeIn);
      }
      return out;
    });
    const toI16 = (f) => Int16Array.from(f, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
    const preSeam = Math.max(
      measureLoopSeamDbfs(toI16(looped[0]), 0, bestLen),
      looped[1] ? measureLoopSeamDbfs(toI16(looped[1]), 0, bestLen) : -240,
    );
    return { loopLen: bestLen, looped, corr: bestCorr, preSeam };
  };

  // Pick highest-correlation candidate (spaced >= 1024 samples from previously failed AAC peaks)
  let chosen = null;
  const tried = [];
  for (const cand of candidates) {
    if (skipLens.some((s) => Math.abs(s - cand.L) < 1024)) continue;
    if (tried.some((t) => Math.abs(t - cand.L) < 256)) continue;
    tried.push(cand.L);
    const res = buildAt(cand.L);
    if (!chosen || res.preSeam < chosen.preSeam) chosen = res;
    if (res.preSeam <= -55) { chosen = res; break; }
    if (tried.length >= 16) break;
  }

  const { loopLen, looped, corr: bestCorr } = chosen;
  const leadIn = Math.max(xfade + 512, 2400);
  const leadOut = 2048;
  const totalLen = leadIn + loopLen + leadOut;
  const padded = looped.map((ch) => {
    const out = new Float32Array(totalLen);
    for (let i = 0; i < totalLen; i++) out[i] = ch[(((i - leadIn) % loopLen) + loopLen) % loopLen];
    return out;
  });

  return { left: padded[0], right: padded[1] ?? null, loopStartHint: leadIn, loopLen, xfade, corr: bestCorr };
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

/**
 * Exact mirror of src/audio/offline.ts measureLoopSeamDbfs (biased-autocorrelation clamped
 * Levinson-Durbin LPC + local collar max + multi-scale local mean step check).
 */
function measureLoopSeamDbfs(samples, loopStart, loopEnd) {
  const scale = 1 / 32768;
  const s = Math.max(0, Math.min(samples.length - 1, Math.floor(loopStart)));
  const e = Math.max(1, Math.min(samples.length, Math.floor(loopEnd)));
  const len = e - s;
  const x = new Float64Array(len);
  for (let i = 0; i < len; i++) x[i] = samples[s + i] * scale;

  const P = Math.min(12, Math.floor(len / 8));
  const R = new Float64Array(P + 1);
  for (let lag = 0; lag <= P; lag++) {
    let sum = 0;
    for (let i = lag; i < len; i++) sum += x[i] * x[i - lag];
    R[lag] = sum / len;
  }
  if (R[0] <= 1e-24) return -240;
  R[0] = R[0] * (1 + 1e-5) + 1e-12;

  const a = new Float64Array(P + 1);
  const aPrev = new Float64Array(P + 1);
  a[0] = 1;
  let err = R[0];
  for (let m = 1; m <= P; m++) {
    let acc = R[m];
    for (let k = 1; k < m; k++) acc += a[k] * R[m - k];
    let kRefl = err > 1e-18 ? -acc / err : 0;
    if (kRefl > 0.999) kRefl = 0.999;
    else if (kRefl < -0.999) kRefl = -0.999;
    aPrev.set(a);
    a[m] = kRefl;
    for (let k = 1; k < m; k++) a[k] = aPrev[k] + kRefl * aPrev[m - k];
    err *= Math.max(1e-6, 1 - kRefl * kRefl);
  }

  const W = 4;
  const collar = Math.min(640, Math.floor((len - P) / 2));
  let refLpc = 0;
  const evalWin = (base) => {
    let sq = 0;
    for (let j = 0; j < W; j++) {
      let r = x[base + j];
      for (let k = 1; k <= P; k++) r += a[k] * x[base + j - k];
      sq += r * r;
    }
    return Math.sqrt(sq / W);
  };
  for (let base = P; base + W <= P + collar; base += W) { const v = evalWin(base); if (v > refLpc) refLpc = v; }
  for (let base = Math.max(P + collar, len - collar); base + W <= len; base += W) { const v = evalWin(base); if (v > refLpc) refLpc = v; }

  let seamLpc = 0;
  for (let start = 0; start <= P - W; start++) {
    let sq = 0;
    for (let j = 0; j < W; j++) {
      const m = start + j;
      let r = x[m];
      for (let k = 1; k <= P; k++) r += a[k] * x[(m - k + len) % len];
      sq += r * r;
    }
    const v = Math.sqrt(sq / W);
    if (v > seamLpc) seamLpc = v;
  }
  const excessLpc = Math.max(0, seamLpc - refLpc * 1.2 - 1e-4);

  let excessDc = 0;
  for (const mw of [16, 64, 128]) {
    const mBlocks = Math.floor(len / mw);
    if (mBlocks < 6) continue;
    let sumH = 0, sumT = 0;
    for (let j = 0; j < mw; j++) { sumH += x[j]; sumT += x[len - mw + j]; }
    const seamDc = Math.abs(sumH / mw - sumT / mw);
    const sideBlocks = Math.min(Math.max(16, Math.ceil(640 / mw)), Math.floor(mBlocks / 2));
    const diffs = [];
    const bMean = (off) => { let s0 = 0; for (let j = 0; j < mw; j++) s0 += x[off + j]; return s0 / mw; };
    let prev = bMean(0);
    for (let b = 1; b < sideBlocks; b++) { const c = bMean(b * mw); diffs.push(Math.abs(c - prev)); prev = c; }
    const tStart = Math.max(sideBlocks * mw, len - sideBlocks * mw);
    let prevT = bMean(tStart);
    for (let off = tStart + mw; off + mw <= len; off += mw) { const c = bMean(off); diffs.push(Math.abs(c - prevT)); prevT = c; }
    if (diffs.length < 4) continue;
    diffs.sort((u, v) => u - v);
    const refDc = Math.max(diffs[diffs.length - 1] * 1.15, (diffs[Math.floor(diffs.length * 0.5)] / 0.6745) * 4.3);
    const ex = Math.max(0, seamDc - refDc);
    if (ex > excessDc) excessDc = ex;
  }

  return 20 * Math.log10(Math.max(Math.max(excessLpc, excessDc), 1e-12));
}

/** Verify post-decode seam at the exact pre-encoded loop boundaries (MP4 edit-list preserves delta=0). */
function verifyPostDecodeLoop(pcm, loopStart, loopLen) {
  const loopEnd = loopStart + loopLen;
  if (loopEnd >= pcm.frames) {
    throw new Error(`Decoded PCM (${pcm.frames}) shorter than loopEnd (${loopEnd})`);
  }
  const seamL = measureLoopSeamDbfs(pcm.left, loopStart, loopEnd);
  const seamR = pcm.right ? measureLoopSeamDbfs(pcm.right, loopStart, loopEnd) : -240;
  return { loopStart, loopEnd, seamDb: Math.max(seamL, seamR) };
}

async function build() {
  await ensureRawSources();
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'coastline-audio-'));
  const unzipDir = path.join(tmpRoot, 'unzip');
  const stageDir = path.join(tmpRoot, 'stage');
  mkdirSync(unzipDir, { recursive: true });
  mkdirSync(stageDir, { recursive: true });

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
        const memberOut = path.join(unzipDir, asset.zipMember);
        if (!existsSync(memberOut)) execFileSync('unzip', ['-qo', rawPath, asset.zipMember, '-d', unzipDir]);
        inputPath = memberOut;
      }

      const xfadeSec = asset.xfadeSec ?? CROSSFADE_SEC;
      // Decode slightly longer slice for loops so correlation search has room to find the best period
      const extraSec = asset.loop ? xfadeSec + ((asset.duration ?? 0) > 4 ? 0.6 : 0.2) : 0;
      const decoded = decodeToFloat32(inputPath, asset.start ?? 0, (asset.duration ?? 0) + extraSec, asset.sampleRate, asset.channels, srcMeta.lowpass);
      normalizeAndRemoveDc(decoded.left, decoded.right, 0.84);

      const stagedOut = path.join(stageDir, asset.outPath);
      let loopStart = 0, loopEnd = 0, crossfadeSamples, postPcm;
      let seamNote = 'one-shot';

      if (asset.loop) {
        const skipLens = [];
        let checked = null, looped = null;
        for (let attempt = 0; attempt < 6; attempt++) {
          looped = buildSeamlessLoop(decoded.left, decoded.right, asset.sampleRate, xfadeSec, skipLens);
          encodeFloat32ToM4a(looped.left, looped.right, asset.sampleRate, asset.bitrate, stagedOut);
          postPcm = decodeM4aInt16(stagedOut, asset.sampleRate, asset.channels);
          checked = verifyPostDecodeLoop(postPcm, looped.loopStartHint, looped.loopLen);
          if (checked.seamDb <= LOOP_SEAM_MAX_DBFS) break;
          skipLens.push(looped.loopLen);
        }
        if (!checked || checked.seamDb > LOOP_SEAM_MAX_DBFS) {
          throw new Error(`${asset.id} seam ${checked?.seamDb.toFixed(1)} dBFS > ${LOOP_SEAM_MAX_DBFS} dBFS`);
        }
        loopStart = checked.loopStart;
        loopEnd = checked.loopEnd;
        crossfadeSamples = looped.xfade;
        seamNote = `seam ${checked.seamDb.toFixed(1)} dBFS (corr ${looped.corr.toFixed(2)})`;
      } else {
        applyOneShotFades(decoded.left, decoded.right, asset.sampleRate);
        encodeFloat32ToM4a(decoded.left, decoded.right, asset.sampleRate, asset.bitrate, stagedOut);
        postPcm = decodeM4aInt16(stagedOut, asset.sampleRate, asset.channels);
      }

      const fileBuf = readFileSync(stagedOut);
      const bytes = fileBuf.byteLength;
      if (bytes >= SINGLE_FILE_MAX_BYTES) throw new Error(`${asset.id} exceeds 25 MiB (${bytes} B)`);
      const sha256 = sha256Hex(fileBuf);
      const decodedBytes = postPcm.left.byteLength + (postPcm.right ? postPcm.right.byteLength : 0);

      totalBytes += bytes;
      if (asset.car) carDecoded.set(asset.car, (carDecoded.get(asset.car) ?? 0) + decodedBytes);
      else sharedDecodedBytes += decodedBytes;

      const changes = asset.loop
        ? 'Trimmed, high-pass filtered (22 Hz), DC-removed, peak-normalised, correlation-aligned 40 ms loop crossfaded, re-encoded to 48 kHz AAC-LC'
        : 'Trimmed, high-pass filtered (22 Hz), DC-removed, peak-normalised, faded, re-encoded to 48 kHz AAC-LC';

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
        licenceUrl: LIC_URLS[srcMeta.licence],
        changes,
        ...(srcMeta.notes ? { notes: srcMeta.notes } : {}),
        loopStart,
        loopEnd,
        ...(crossfadeSamples !== undefined ? { crossfadeSamples } : {}),
        ...(asset.car !== undefined ? { car: asset.car } : {}),
        ...(asset.rpm !== undefined ? { rpm: asset.rpm } : {}),
        ...(asset.load !== undefined ? { load: asset.load } : {}),
      });
      console.log(`built ${asset.id.padEnd(18)} ${(bytes / 1024).toFixed(1).padStart(6)} KB | PCM ${(decodedBytes / 1024).toFixed(0).padStart(5)} KB | ${seamNote}`);
    }

    let maxCarDecoded = 0;
    for (const [car, bytes] of carDecoded.entries()) {
      if (bytes > CAR_DECODED_CAP) throw new Error(`Car ${car} PCM ${bytes} > ${CAR_DECODED_CAP}`);
      if (bytes > maxCarDecoded) maxCarDecoded = bytes;
    }
    if (totalBytes > DISK_BUDGET_BYTES) throw new Error(`Total disk ${totalBytes} > ${DISK_BUDGET_BYTES}`);
    if (sharedDecodedBytes > SHARED_DECODED_CAP) throw new Error(`Shared PCM ${sharedDecodedBytes} > ${SHARED_DECODED_CAP}`);
    if (sharedDecodedBytes + maxCarDecoded > ACTIVE_DECODED_CAP) throw new Error(`Active PCM > ${ACTIVE_DECODED_CAP}`);

    writeFileSync(path.join(stageDir, 'manifest.json'), `${JSON.stringify({ version: 1, totalBytes, entries }, null, 2)}\n`, 'utf8');

    // Only replace public/assets/audio AFTER every asset, seam check, and budget check succeeded
    mkdirSync(OUT_DIR, { recursive: true });
    rmSync(path.join(OUT_DIR, 'cars'), { recursive: true, force: true });
    rmSync(path.join(OUT_DIR, 'shared'), { recursive: true, force: true });
    cpSync(path.join(stageDir, 'cars'), path.join(OUT_DIR, 'cars'), { recursive: true });
    cpSync(path.join(stageDir, 'shared'), path.join(OUT_DIR, 'shared'), { recursive: true });
    cpSync(path.join(stageDir, 'manifest.json'), path.join(OUT_DIR, 'manifest.json'));

    console.log(
      `\nBuilt ${entries.length} entries: ${(totalBytes / 1_000_000).toFixed(2)} MB disk, ${(sharedDecodedBytes / 1_000_000).toFixed(2)} MB shared PCM, ${(maxCarDecoded / 1_000_000).toFixed(2)} MB max car PCM`,
    );
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

await build();
