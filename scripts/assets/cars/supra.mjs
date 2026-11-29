// Toyota GR Supra GT300 (kadir kandemir, Sketchfab). Faces +Z, in metres, right-hand
// drive. One mesh per material, so wheels, steering wheel, displays and lamps are cut
// out by box. Materials are numbered, not named.

import { Document } from '@gltf-transform/core';
import sharp from 'sharp';

// The centre monitor is untextured, so pruning would drop its dash UVs. It gets a
// near-black map (two shades, or it becomes a plain factor again).
const dark = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => Array(3).fill(i >> 5)).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();
const red = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => (i >> 5 ? [150, 8, 4] : [132, 6, 3])).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();
const mapped = (name, image) => (material) => {
  const doc = Document.fromGraph(material.getGraph());
  material.setBaseColorFactor([1, 1, 1, 1]).setAlphaMode('OPAQUE')
    .setBaseColorTexture(doc.createTexture(name).setImage(image).setMimeType('image/png'));
};

/** The steering wheel with its grips and buttons, in front of the right-hand seat. */
const WHEEL_BOX = { min: [-0.66, 0.46, -0.2], max: [-0.14, 0.86, 0.06] };

const mirrored = (t, min, max) => t.c.every((v, a) => {
  const at = a === 0 ? Math.abs(v) : v;
  return at >= min[a] && at <= max[a];
});

export default {
  source: 'supra.glb',
  forward: '+z',
  up: '+y',
  scale: 1,
  tyres: { material: /^19_-_Default$/ },
  wheelSplit: 'cylinder',
  groups: [
    { group: 'spin', material: /^(19_-_Default|rims_chromes)$/ },
    // Calipers and the discs behind the rims: they steer with the wheel.
    { group: 'hub', material: /^20_-_Default$/, wheel: { reach: 0.22, side: 0.18, island: true } },
    // The cage tube over the windscreen, which crosses the driver's view.
    { group: 'overhead', material: /^09_-_Default$/, islandIn: { min: [-0.61, 1.04, -0.12], max: [0.61, 1.1, 0.05] } },
    { group: 'steering', material: /^(11_-_Default|INT_DETAILS)/, islandIn: WHEEL_BOX },
    // A narrow second layer over the top of the dash display, which would repeat it there.
    { group: 'hidden', material: /^INT_LCD/, islandIn: { min: [-0.5, 0.785, 0.15], max: [-0.3, 0.83, 0.3] } },
    // The dash display, and the white monitor in the middle of the dashboard.
    { group: 'screen', material: /^INT_LCD/ },
    { group: 'screen', material: /^material_0$/, rename: 'Monitor', where: (t) => Math.abs(t.c[0]) < 0.4 },
    // The door mirrors' glass shares the monitor's material.
    { group: 'mirrors', material: /^material_0$/, where: (t) => Math.abs(t.c[0]) > 0.7 },
    {
      group: 'lamps_head', material: /^03_-_Default$/,
      where: (t) => mirrored(t, [0.42, 0.52, 1.75], [0.8, 0.66, 1.98]),
    },
    // The tail lamps are painted onto the body's texture, which also covers the white
    // paint round them: the clear lens over each lamp, exactly its shape, glows instead.
    { group: 'lamps_brake', material: /^06_-_Default$/, rename: 'TailLamp', where: (t) => t.c[2] < -1.5 },
  ],
  simplify: [
    { material: /^(rims_chromes|11_-_Default)$/, ratio: 0.85, error: 0.001 },
  ],
  materials: [
    { match: /^Monitor$/, edit: mapped('monitor', dark) },
    { match: /^TailLamp$/, edit: mapped('tail_lamp', red) },
  ],
  textures: { size: 1024, sizes: [{ match: /^01_-_Default$|^11_-_Default$/, size: 2048 }], quality: 85 },
  screenUv: 'planar-each',
  occlusion: { materials: /_-_Default|^INT_/, clear: /^(windows_int|06_-_Default|TailLamp|Monitor)/ },
  steeringRake: 18,
};
