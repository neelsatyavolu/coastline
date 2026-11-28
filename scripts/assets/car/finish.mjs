// Materials, textures, credit and compression for a built car.
import sharp from 'sharp';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

/** Extensions the game draws another way: glass gets a plain transparent material. */
const DROP = ['KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_dispersion'];

export function editMaterials(doc, edits = []) {
  for (const material of doc.getRoot().listMaterials()) {
    for (const name of DROP) material.setExtension(name, null);
    for (const { match, edit } of edits) if (match.test(material.getName())) edit(material);
  }
}

const slots = (m) => [
  m.getBaseColorTexture(), m.getNormalTexture(), m.getMetallicRoughnessTexture(),
  m.getOcclusionTexture(), m.getEmissiveTexture(),
];

/** Resizes every texture to the largest size any material using it asks for, as WebP. */
export async function shrinkTextures(doc, { size = 1024, sizes = [], quality = 88 } = {}) {
  const root = doc.getRoot();
  for (const texture of root.listTextures()) {
    const users = root.listMaterials().filter((m) => slots(m).includes(texture)).map((m) => m.getName());
    const limit = Math.max(...users.map((name) => sizes.find((s) => s.match.test(name))?.size ?? size), 1);
    const [width] = texture.getSize() ?? [0];
    const image = sharp(texture.getImage()).resize({ width: Math.min(width || limit, limit), withoutEnlargement: true });
    texture.setImage(await image.webp({ quality, effort: 6 }).toBuffer()).setMimeType('image/webp');
  }
  if (root.listTextures().length) doc.createExtension(EXTTextureWebP).setRequired(true);
}

export function copyCredit(doc, sourceAsset) {
  const extras = sourceAsset?.extras ?? {};
  for (const field of ['title', 'author', 'license']) {
    if (typeof extras[field] !== 'string') throw new Error(`The source has no asset.extras.${field}; add the credit by hand`);
  }
  const asset = doc.getRoot().getAsset();
  asset.extras = { title: extras.title, author: extras.author, license: extras.license, source: extras.source ?? '' };
}

export async function compress(doc) {
  await doc.transform(dedup(), weld(), prune({ keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
}
