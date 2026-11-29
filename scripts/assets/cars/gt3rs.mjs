// Porsche 911 GT3 RS, 992 (Black Snow, Sketchfab). Faces +Z, in metres. Clean named
// nodes; one tyre mesh per corner. The source's wheels are a little larger than the
// real car's. It ships alternative parts on top of each other (two exhaust tips, two
// dash tops, two window trims), and rear seats the RS does not have.

import { Document } from '@gltf-transform/core';
import sharp from 'sharp';

// The cluster and centre display are untextured, so pruning would drop their dash UVs.
// They get a near-black map (two shades, or it becomes a plain factor again).
const dark = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => Array(3).fill(i >> 5)).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();
const mapped = (name, image) => (material) => {
  const doc = Document.fromGraph(material.getGraph());
  material.setBaseColorFactor([1, 1, 1, 1])
    .setBaseColorTexture(doc.createTexture(name).setImage(image).setMimeType('image/png'));
};
// A textured lamp glows at the game's full strength; untextured ones barely show.
const red = await sharp(
  Buffer.from(Array.from({ length: 64 }, (_, i) => (i >> 5 ? [150, 8, 4] : [132, 6, 3])).flat()),
  { raw: { width: 8, height: 8, channels: 3 } },
).png().toBuffer();

/** The source repeats one prefix on every name. */
const named = (name) => new RegExp(`^(TwiXeR_992_)?${name}`);

export default {
  source: 'gt3rs.glb',
  forward: '+z',
  up: '+y',
  tyres: { material: /^Scene_-_Root/ },
  wheelSplit: 'quadrant',
  groups: [
    {
      group: 'hidden',
      node: /exhausttip_3_chrome\/|door_[LR]_chrome_end\/|dash_noclock\/|seats_R\/|amdb11_misc\.|ID10_chrome|undercarriage|symbols_1\.003_0/,
    },
    // The inner face of the glass would only darken the view twice.
    { group: 'hidden', material: /glass_int/ },
    { group: 'hub', material: /^amdb11_caliper/ },
    { group: 'spin', node: /\/Object_4\.|style_1_chrome_wheels|amdb11_brakedisc/ },
    { group: 'steering', node: /TwiXeR_992_steer_3\// },
    // The two halves of the instrument cluster and the centre display.
    { group: 'screen', material: named('(gauges_1\\.|gps_screen)') },
    { group: 'mirrors', node: /_mirror\.00[12]_0$/ },
    { group: 'lamps_head', node: /headlight_[LR]_led\//, material: named('headlight') },
    { group: 'lamps_brake', material: named('(brakelight_1\\.002|taillight_running)') },
  ],
  // Black parts that differ only slightly share a material: one set inside, one outside.
  merge: [
    {
      from: named('(ID0[1245]_(?!stitch)|plastic\\.004|plastic_1\\.|plastic_2\\.|upper_leather|rubbertrim\\.011|speakers|carpet\\.001|seatbelt|ID08_fabric_002\\.001|seat_leather\\.004)'),
      to: 'TwiXeR_992_seat_leather.004',
    },
    {
      from: named('(plastic_mgl|engine|rubbertrim\\.00[89]|rivet|carPaint\\.008|blackGlass|antichrome\\.001|exhausttip|plastic_smooth|chrome\\.003|symbols_3)'),
      to: 'TwiXeR_992_plastic_mgl_060606FF.001',
    },
    { from: /^TwiXeR_992\.001$/, to: 'TwiXeR_992_plastic_mgl_060606FF.001' },
    { from: named('(ID03_stitch_001_111111FF|ID08_fabric_002(centerconsolestructure|_B60000FF)|seat_leather_2|red\\.001)'), to: 'TwiXeR_992_ID03_stitch_001_111111FF.006' },
    { from: named('(int_chrome|gauges_chrome)'), to: 'TwiXeR_992_int_chrome.007' },
    { from: /^amdb11_misc_chrome|^amdb11_brake/, to: 'amdb11_brake.002' },
    { from: named('(ID03_stitch_001vents_a|ID08_fabric_002_FFFFFFFF|dash_clock)'), to: 'TwiXeR_992_ID03_stitch_001vents_a.003' },
    { from: named('GT3RS_black'), to: 'TwiXeR_992_wheels_chrome_1' },
  ],
  simplify: [
    { material: /^Scene_-_Root/, ratio: 0.55, error: 0.002 },
    { material: named('(wheels_chrome|rubbertrim\\.011|led_lights|gauges_chrome_2)'), ratio: 0.7, error: 0.001 },
  ],
  // The source draws most of its black parts as mirrors (metal 1, roughness 0).
  materials: [
    {
      match: named('(plastic_mgl|headlight_1\\.001$|seat_leather\\.004|ID03_stitch)'),
      edit: (m) => m.setMetallicFactor(0).setRoughnessFactor(0.5),
    },
    { match: named('(gauges_1\\.|gps_screen)'), edit: mapped('screen_dark', dark) },
    { match: named('(brakelight_1\\.002|taillight_running)'), edit: mapped('tail_lamp', red) },
    // The RS cabin is black Race-Tex; the source's greys wash out in the cockpit light.
    { match: named('seat_leather\\.004'), edit: (m) => m.setBaseColorFactor([0.016, 0.016, 0.018, 1]) },
    // The steering wheel rim's suede.
    { match: named('carpet\\.002$'), edit: (m) => m.setBaseColorFactor([0.07, 0.07, 0.075, 1]) },
    { match: named('headlight_1\\.001_2$'), edit: (m) => m.setBaseColorFactor([0.1, 0.1, 0.11, 1]) },
  ],
  textures: { size: 1024, quality: 85 },
  screenUv: 'planar-each',
  // The tachometer stands between the cluster's halves, so each shows one small figure
  // rather than the whole dash; the sliver under the dial shows the bottom bar.
  screenCrops: [
    { box: { min: [-0.57, 0.84, -0.7], max: [-0.4, 0.97, -0.5] }, u: [-0.215, 0.385], v: [0.27, 0.71] },
    { box: { min: [-0.29, 0.84, -0.7], max: [-0.12, 0.97, -0.5] }, u: [0.615, 1.215], v: [0.27, 0.71] },
    { box: { min: [-0.39, 0.85, -0.7], max: [-0.31, 0.9, -0.5] }, u: [0.09, 0.91], v: [0.205, 0.27] },
  ],
  occlusion: { materials: /^(TwiXeR|amdb11_misc)/, clear: /glass|headlight|brakelight|taillight/i },
  steeringRake: 20,
};
