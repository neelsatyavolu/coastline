import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(process.argv[2]);
console.log('extensions', doc.getRoot().listExtensionsUsed().map((e) => e.extensionName).join(','));
for (const m of doc.getRoot().listMaterials()) {
  const t = (x) => x ? `${x.getSize()?.join('x')}` : '-';
  console.log(m.getName().replace(/MI_Mercedes_AMG_GT3_Evo_|MI_/g, ''), '| base', t(m.getBaseColorTexture()), 'mr', t(m.getMetallicRoughnessTexture()), 'n', t(m.getNormalTexture()), 'em', t(m.getEmissiveTexture()), m.getEmissiveFactor().map((v)=>v.toFixed(1)).join(','), '| M', m.getMetallicFactor().toFixed(2), 'R', m.getRoughnessFactor().toFixed(2), m.getAlphaMode(), m.getDoubleSided() ? 'DS' : '', m.listExtensions().map((e)=>e.extensionName).join(','));
}
const want = ['Livery', 'Lights', 'Tyre', 'Cockpit_Screen', 'windows_Glass', 'Exterior_Details', 'Rim'];
const tiles = [];
for (const m of doc.getRoot().listMaterials()) {
  const key = want.find((w) => m.getName().includes('Evo_' + w));
  const tex = m.getBaseColorTexture();
  if (!key || !tex || tiles.some((x) => x.key === key)) continue;
  tiles.push({ key, input: await sharp(tex.getImage()).resize(420, 420, { fit: 'contain' }).flatten({ background: '#808' }).png().toBuffer() });
}
await sharp({ create: { width: 1700, height: 850, channels: 3, background: '#222' } })
  .composite(tiles.map((x, i) => ({ input: x.input, left: (i % 4) * 424, top: ((i / 4) | 0) * 424 })))
  .jpeg().toFile(process.argv[3]);
console.log(tiles.map((x) => x.key).join(' | '));
