// Downloads the two third-party cars used by the traffic into assets-raw/traffic.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
export const RAW = process.env.TRAFFIC_RAW ?? path.join(ROOT, 'assets-raw/traffic');
const THREE_EXAMPLES = 'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf';

export const SOURCES = {
  'CarConcept.glb':
    'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb',
  'ferrari.glb': `${THREE_EXAMPLES}/ferrari.glb`,
  'ferrari_ao.png': `${THREE_EXAMPLES}/ferrari_ao.png`,
};

export async function fetchSources() {
  await fs.mkdir(RAW, { recursive: true });
  for (const [name, url] of Object.entries(SOURCES)) {
    const file = path.join(RAW, name);
    if (existsSync(file)) continue;
    const response = await fetch(url, { headers: { 'User-Agent': 'asset-fetch/1.0' } });
    if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
    await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
    console.log('downloaded', name);
  }
}

if (process.argv[1] === import.meta.filename) await fetchSources();
