// Porsche Taycan (Mikhail Hamanovich, Sketchfab). Faces +Z. Three million triangles,
// 1.6 million of them in the tyres. Each axle is one node with the left and right
// wheels merged, so the wheels are split by quadrant. See car-models.md.

const WHEEL_NODES = /polySurface15(34|97)(\/|$)/;
/** The crest in each hub cap. */
const HUB_BADGES = /polySurface159[68](\/|$)/;
/** The steering wheel and its boss (frame M). */
const WHEEL_BOX = { min: [0.29, 0.7, 0.48], max: [0.7, 1.07, 0.68] };

export default {
  source: 'taycan.glb',
  forward: '+z',
  up: '+y',
  centre: [0, -0.0063],
  tyres: { material: /^Rubber1$/ },
  wheelSplit: 'quadrant',
  groups: [
    { group: 'hub', material: /^brake$/, node: WHEEL_NODES },
    { group: 'spin', material: /^(Rubber1|Whel_color_black|Whel_color_white|whell_metal|lambert1)$/, node: WHEEL_NODES },
    { group: 'spin', node: HUB_BADGES },
    { group: 'steering', material: /^(Carbon_black1|znack1)$/, islandIn: WHEEL_BOX },
    { group: 'mirrors', material: /^MIRROR$/ },
    { group: 'lamps_head', material: /^headlight_white_color$/ },
    { group: 'lamps_brake', material: /^red_headlight$/ },
  ],
  simplify: [
    { material: /^Rubber1$/, ratio: 0.032, error: 0.02 },
    { material: /^Whel_color_black$/, ratio: 0.11, error: 0.004 },
    { material: /^whell_metal$/, ratio: 0.13, error: 0.004 },
    { material: /^Whel_color_white$/, ratio: 0.28, error: 0.002 },
    { material: /^(lambert1|brake)$/, ratio: 0.4, error: 0.004 },
    { material: /^corpus1$/, ratio: 0.17, error: 0.0008 },
    { material: /^Black_plastick1$/, ratio: 0.16, error: 0.0015 },
    { material: /^Headlight_metal1$/, ratio: 0.12, error: 0.003 },
    { material: /^(Black_glass1|Carbon_black1)$/, group: 'body', ratio: 0.4, error: 0.001 },
    { material: /headlight_white|red_headlight/, ratio: 0.6, error: 0.001 },
    { material: /^(Black_metal1|SKIN)$/, ratio: 0.5, error: 0.0015 },
  ],
  // The source's paint normals are smeared across panel edges, which reflects the
  // ground in dark shards down the doors.
  creaseNormals: [{ material: /^corpus1$/, degrees: 35 }],
  // The lamps' stand-in colours are bright green and pure red. Trim, seats and headliner
  // are all the same pure black, which would merge them into one material and leave the
  // cabin unreadable: each gets its own dark colour (linear values).
  materials: [
    { match: /^Carbon_black1$/, edit: (m) => m.setBaseColorFactor([0.011, 0.012, 0.015, 1]) },
    { match: /^SKIN$/, edit: (m) => m.setBaseColorFactor([0.024, 0.018, 0.014, 1]) },
    { match: /^Potolok1$/, edit: (m) => m.setBaseColorFactor([0.034, 0.037, 0.042, 1]) },
    { match: /^headlight_white_color$/, edit: (m) => m.setBaseColorFactor([0.75, 0.77, 0.8, 1]) },
    { match: /^red_headlight$/, edit: (m) => m.setBaseColorFactor([0.22, 0.004, 0.004, 1]) },
  ],
  textures: { size: 512, quality: 85 },
  // The source has no display: this is the curved cluster in front of the driver.
  screenQuad: { centre: [-0.51, 0.955, -0.812], width: 0.25, height: 0.095, tilt: 4 },
  screenUv: 'planar',
  steeringRake: 23,
};
