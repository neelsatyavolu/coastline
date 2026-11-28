// McLaren 765LT (Ddiaz Design, Sketchfab). Faces +Z. The body is one mesh per
// material; the wheels are hundreds of small meshes, split by quadrant. The
// source's vertex colours are dropped by the pipeline. See car-models.md, "765lt".
import { Document } from '@gltf-transform/core';
import sharp from 'sharp';

// The tail lamps share the head lamps' near-white texture, which glows weakly through a
// red emissive. They get their own copy of the material with a red texture (two shades,
// because the pipeline turns a texture of one colour back into a plain factor).
const shades = [[150, 8, 4], [132, 6, 3]];
const lampRed = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => shades[(i >> 5) & 1]).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();
const paintRed = (material) => {
  const doc = Document.fromGraph(material.getGraph());
  material.setBaseColorTexture(doc.createTexture('tail_lamp').setImage(lampRed).setMimeType('image/png'));
};

export default {
  source: '765lt.glb',
  forward: '+z',
  up: '+y',
  centre: [0, 0.0002],
  // Body as near the spec's centre as the 6 cm axle tolerance allows.
  axleMid: 0,
  tyres: { material: /Wheel1D_Material$/ },
  wheelSplit: 'quadrant',
  groups: [
    { group: 'spin', material: /Wheel1D_Material$/ },
    { group: 'hub', material: /CallipersCalliperGloss_Material$/ },
    // The inner face of the glass would only darken the view twice.
    { group: 'hidden', material: /WindowInside_Material$/ },
    {
      group: 'steering', material: /(InteriorA|Carbon1M|Badge[A-Za-z]*|Coloured)_Material$/,
      islandIn: { min: [0.13, 0.535, 0.36], max: [0.51, 0.885, 0.6] },
    },
    // The tinted lenses over the tail lamps left the brake light too faint to see.
    {
      group: 'hidden', material: /Window_Material$/,
      islandIn: { min: [-0.86, 0.68, -2.2], max: [0.86, 0.83, -1.7] },
    },
    // The upright centre display.
    { group: 'screen', material: /InteriorA_Material$/, islandIn: { min: [-0.11, 0.5, 0.51], max: [0.035, 0.71, 0.65] } },
    { group: 'mirrors', material: /Coloured_Material$/, where: (t) => Math.abs(t.c[0]) > 0.89 && t.island.triangles === 35 },
    { group: 'lamps_head', material: /LightA_Material$/, where: (t) => t.c[2] > 1 },
    { group: 'lamps_brake', material: /LightA_Material$/, where: (t) => t.c[2] < -1, rename: 'TailLamp' },
  ],
  materials: [{ match: /^TailLamp$/, edit: paintRed }],
  textures: { size: 1024, quality: 85 },
  // The cluster behind the wheel is an empty hood in the source: a display is added there.
  screenQuad: { centre: [-0.32, 0.715, -0.79], width: 0.21, height: 0.075, tilt: 25 },
  screenUv: 'planar',
  steeringRake: 10,
};
