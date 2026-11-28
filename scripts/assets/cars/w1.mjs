// McLaren W1 (Ddiaz Design, Sketchfab). Faces +Z. The body is one mesh per
// material and each wheel one mesh per corner; some meshes hang from unused skin
// joints. The `amiss_mps` materials are translucent copies of the cabin and the
// lamps lying exactly on them. See car-models.md, "w1".
import { Document } from '@gltf-transform/core';
import sharp from 'sharp';

// The tail lamps are dim grey under a clear red lens, so the lens itself is the lamp.
// A lamp takes its colour from its texture: give the lens a red one. Two shades,
// because the pipeline turns a texture of one colour back into a plain factor.
const shades = [[118, 5, 3], [104, 3, 2]];
const lensRed = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => shades[(i >> 5) & 1]).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();
const paintLens = (material) => {
  const doc = Document.fromGraph(material.getGraph());
  material.setBaseColorTexture(doc.createTexture('tail_lens').setImage(lensRed).setMimeType('image/png'));
  // The lens has no texture coordinates; any point of a solid colour will do.
  for (const primitive of material.listParents().filter((p) => p.propertyType === 'Primitive')) {
    const uv = new Float32Array(primitive.getAttribute('POSITION').getCount() * 2);
    primitive.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv)
      .setBuffer(doc.getRoot().listBuffers()[0]));
  }
};

export default {
  source: 'w1.glb',
  forward: '+z',
  up: '+y',
  centre: [0, 0],
  // Body as near the spec's centre as the 6 cm axle tolerance allows.
  axleMid: 0.01,
  tyres: { material: /Wheel1A_3D_3DWheel1A/ },
  wheelSplit: 'named',
  groups: [
    { group: 'hidden', material: /^amiss_mps/ },
    { group: 'spin', material: /Wheel1A_3D_3DWheel1A/ },
    { group: 'hub', material: /Calliper|^calipe_color/ },
    {
      group: 'steering', material: /(InteriorA|Carbon1M|GrilleNoAlpha[0-9]A|GrilleAlphaTest6A)_Material1$/,
      // The column stalks reach further forward than 0.49, and the binnacle's left
      // dial sits up beside the rim: both stay still.
      islandIn: { min: [0.11, 0.55, 0.31], max: [0.5, 0.86, 0.49] },
      where: (t) => !(t.island.centre[0] > 0.44 && t.island.centre[1] > 0.74),
    },
    // The face of the upright centre display (the piece in this box that looks at the driver).
    {
      group: 'screen', material: /InteriorA_Material1$/,
      islandIn: { min: [-0.09, 0.43, 0.39], max: [0.09, 0.71, 0.51] },
      where: (t) => t.island.triangles === 585,
    },
    // The instrument cluster behind the wheel: a second display.
    {
      group: 'screen', material: /InteriorA_Material1$/,
      islandIn: { min: [0.14, 0.68, 0.54], max: [0.46, 0.83, 0.65] },
      where: (t) => t.island.triangles === 447,
    },
    { group: 'mirrors', material: /Coloured_Material1$/, where: (t) => Math.abs(t.c[0]) > 0.92 && t.island.triangles === 151 },
    { group: 'lamps_head', material: /LightA_Material1$/, where: (t) => t.c[2] > 1 },
    { group: 'lamps_brake', material: /LightA_Material1$/, where: (t) => t.c[2] < -1 },
    { group: 'lamps_brake', material: /^red_glass$/ },
  ],
  // 383k triangles without the copies: trim the two densest body materials to fit.
  simplify: [
    { material: /(Carbon1M|Coloured)_Material1$/, group: 'body', ratio: 0.72, error: 0.0008 },
  ],
  materials: [
    // Blended for a few hundred see-through triangles, which would leave the whole cabin unsorted.
    { match: /InteriorA_Material1$/, edit: (m) => m.setAlphaMode('MASK').setAlphaCutoff(0.3) },
    { match: /^red_glass$/, edit: paintLens },
  ],
  textures: { size: 1024, quality: 85 },
  screenUv: 'planar-each',
  steeringRake: 6.8,
};
