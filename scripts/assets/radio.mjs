// Builds the radio's music: downloads each original into assets-raw/radio (one
// folder per track) and encodes it into public/assets/radio. Needs ffmpeg.
// Prints each file's size and SHA-256 for src/radio/stations.ts.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { STATIONS } from '../../src/radio/stations.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RAW = path.join(ROOT, 'assets-raw/radio');
const OUT = path.join(ROOT, 'public/assets/radio');
/** Integrated loudness in LUFS: the radio bus level of the sound design. */
const TARGET = 'loudnorm=I=-20:TP=-2:LRA=11';
const BITRATE = '72k';

const run = promisify(execFile);
const ffmpeg = (args) => run('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { maxBuffer: 32 * 1024 * 1024 });

async function original(track) {
  const folder = path.join(RAW, path.parse(track.file).name);
  const file = path.join(folder, `original${path.extname(new URL(track.download).pathname)}`);
  if (existsSync(file)) return file;
  await fs.mkdir(folder, { recursive: true });
  const response = await fetch(track.download, { headers: { 'User-Agent': 'asset-fetch/1.0' } });
  if (!response.ok) throw new Error(`${response.status} fetching ${track.download}`);
  await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
  console.log('downloaded', track.title);
  return file;
}

/** Two passes, so the level is set by one gain over the whole track. */
async function encode(input, output) {
  const first = await ffmpeg(['-i', input, '-vn', '-af', `${TARGET}:print_format=json`, '-f', 'null', '-']);
  const seen = JSON.parse(first.stderr.slice(first.stderr.lastIndexOf('{'), first.stderr.lastIndexOf('}') + 1));
  const filter = `${TARGET}:linear=true:measured_I=${seen.input_i}:measured_TP=${seen.input_tp}`
    + `:measured_LRA=${seen.input_lra}:measured_thresh=${seen.input_thresh}:offset=${seen.target_offset}`;
  // aac_at is Apple's encoder, clearly better than ffmpeg's own at this rate.
  const encoder = process.platform === 'darwin' ? 'aac_at' : 'aac';
  await ffmpeg([
    '-i', input, '-vn', '-map_metadata', '-1', '-af', filter, '-ar', '44100', '-ac', '2',
    '-c:a', encoder, '-b:a', BITRATE, '-movflags', '+faststart', output,
  ]);
}

await fs.mkdir(OUT, { recursive: true });
let total = 0;
for (const track of STATIONS.flatMap((station) => station.tracks)) {
  const output = path.join(OUT, track.file);
  await encode(await original(track), output);
  const data = await fs.readFile(output);
  total += data.length;
  console.log(track.file, data.length, createHash('sha256').update(data).digest('hex'));
}
console.log('total', total);
