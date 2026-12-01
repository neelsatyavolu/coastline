// Pagani Huayra (Black Snow, Sketchfab). +Z forward, in metres, left-hand drive,
// untextured. One mesh per corner holds tyre and rim; the spokes, discs, bolts and
// calipers are single meshes across all four, so wheels split by quadrant. Boxes are frame M.

import { Document } from '@gltf-transform/core';
import sharp from 'sharp';

// The dash display is untextured, so pruning would drop its dash UVs. It gets a
// near-black map (two shades, or it becomes a plain factor again).
const dark = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => Array(3).fill(i >> 5)).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();
const darkMap = (material) => {
  const doc = Document.fromGraph(material.getGraph());
  material.setBaseColorFactor([1, 1, 1, 1]).setAlphaMode('OPAQUE')
    .setBaseColorTexture(doc.createTexture('screen_dark').setImage(dark).setMimeType('image/png'));
};

export default {
  source: 'huayra.glb',
  forward: '+z',
  up: '+y',
  scale: 1,
  centre: [0, 0],
  tyres: { material: /^Scene_-_Root\.002$/ },
  wheelSplit: 'quadrant',
  groups: [
    { group: 'spin', material: /^(Scene_-_Root\.002|pag_wheels_b|amdb11_(brake|misc|misc_chrome|badging)\.002)$/ },
    { group: 'hub', material: /^amdb11_caliper\.002$/ },
    // The wheel with its hub, buttons and carbon spokes; the binnacle above stays put.
    {
      group: 'steering', material: /^(PAG_HUAYRA_SW|COMMON_PAGANI_CARBON\.001|PAG_HUAYRA_COCKPIT_FRESNEL|PAG_HUAYRA_COCKPIT)$/,
      islandIn: { min: [0.165, 0.565, 0.56], max: [0.485, 0.8, 0.655] },
    },
    // The panel in the binnacle shows the game's dash.
    { group: 'screen', material: /^GENERIC_LCD$/ },
    { group: 'mirrors', material: /^MIRROR$/ },
    { group: 'lamps_head', material: /^pag_runninglight$/ },
    { group: 'lamps_brake', material: /^(pag_lights|pag_taillight_L|pag_brakelight)$/ },
  ],
  // Near-black pairs that look the same, to stay under the draw limit.
  merge: [
    { from: /^PAG_HUAYRA_BADGES$/, to: 'PAG_HUAYRA_BADGES_SKIN' },
    { from: /^PAG_HUAYRA_MISC\.001$/, to: 'PAG_HUAYRA_MISC_2' },
    { from: /^amdb11_misc\.002$/, to: 'amdb11_brake.002' },
    { from: /^signal_R\.001$/, to: 'PAG_HUAYRA_COCKPIT' },
    { from: /^pag_glass_black$/, to: 'PAG_HUAYRA_PAINT_2' },
  ],
  materials: [{ match: /^GENERIC_LCD$/, edit: darkMap }],
  screenUv: 'planar',
  steeringRake: 15,
};
