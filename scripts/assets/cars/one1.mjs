// Koenigsegg One Pro (Allay Design, Sketchfab), built as the One:1. +Z forward.
// Twelve materials, each one mesh across the whole car, so wheels split by
// quadrant. The glass is see-through texture alpha inside the cockpit, steel and
// outer carbon materials; those islands get their own materials (`rename`) and
// the rest is drawn opaque. See car-models.md, "one1". Boxes are frame M.

/** A box around an island, a centimetre larger all round. */
const around = (min, max) => ({ min: min.map((v) => v - 0.01), max: max.map((v) => v + 0.01) });
/** The same box on the other side of the car. */
const mirror = ({ min, max }) => ({ min: [-max[0], min[1], min[2]], max: [-min[0], max[1], max[2]] });
const pair = (rule) => [rule, { ...rule, islandIn: mirror(rule.islandIn) }];

export default {
  source: 'one1.glb',
  forward: '+z',
  up: '+y',
  scale: 12.194,
  centre: [0, 0.0066],
  tyres: { material: /^KOP_Tyre_Shd$/ },
  wheelSplit: 'quadrant',
  groups: [
    // Caliper pieces sit off the axle; the disc, its bolts, the rim and the tyre are centred on it.
    {
      group: 'hub', material: /^KOP_DiskBrake_Shd$/, wheel: { reach: 0.3, side: 0.35, island: true },
      where: (t) => t.islandHub.radial > 0.12,
    },
    { group: 'spin', material: /^KOP_(Tyre|Rims|DiskBrake)_Shd$/, wheel: { reach: 0.45, side: 0.35 } },
    // Windows.
    { group: 'body', material: /^KOP_Cockpit_Shd$/, rename: 'KOP_Glass', islandIn: around([-0.766, 0.776, 0.238], [0.766, 1.095, 1.292]) },
    { group: 'body', material: /^KOP_Cockpit_Shd$/, rename: 'KOP_Glass', islandIn: around([-0.108, 0.807, -1.082], [0.108, 0.994, -0.839]) },
    ...pair({ group: 'body', material: /^KOP_Cockpit_Shd$/, rename: 'KOP_Glass', islandIn: around([0.54, 0.838, -0.44], [0.765, 1.074, 0.41]) }),
    // Lamp covers and lenses.
    ...pair({ group: 'body', material: /^KOP_Cockpit_Shd$/, rename: 'KOP_HeadGlass', islandIn: around([0.509, 0.518, 1.644], [0.883, 0.701, 2.063]) }),
    ...pair({ group: 'body', material: /^KOP_Cockpit_Shd$/, rename: 'KOP_TailGlass', islandIn: around([0.515, 0.707, -2.062], [0.845, 0.793, -1.837]) }),
    ...pair({ group: 'body', material: /^KOP_Steel_Shd$/, rename: 'KOP_SteelLens', islandIn: around([0.555, 0.74, -2.001], [0.809, 0.759, -1.854]) }),
    // Engine cover slats with cut-outs.
    ...pair({ group: 'body', material: /^KOP_OutCarbonFiber_Shd$/, rename: 'KOP_Slats', islandIn: around([0.107, 0.878, -2.021], [0.263, 1.089, -0.88]) }),
    // The headliner's carbon is mapped as radial streaks, so it gets a plain material.
    { group: 'body', material: /^KOP_Cockpit_Shd$/, rename: 'KOP_Headliner', islandIn: around([-0.562, 0.982, -0.533], [0.562, 1.127, 0.531]) },
    { group: 'body', material: /^KOP_InCarbonFiber_Shd$/, rename: 'KOP_Headliner', islandIn: around([-0.534, 1.032, 0.239], [0.534, 1.098, 0.665]) },
    { group: 'body', material: /^KOP_InCarbonFiber_Shd$/, rename: 'KOP_Headliner', islandIn: around([-0.478, 1.061, -0.425], [0.478, 1.123, 0.373]) },
    // Dials behind the wheel show the game's dash; the centre screen keeps its picture.
    { group: 'screen', material: /^KOP_Emissive_Shd$/, box: { min: [0.25, 0.7, 0], max: [0.46, 0.87, 1] } },
    {
      group: 'steering', material: /^KOP_(Steel|InCarbonFiber|Cockpit|Emissive)_Shd$/,
      islandIn: { min: [0.09, 0.51, 0.28], max: [0.55, 0.94, 0.505] },
    },
    ...pair({ group: 'mirrors', material: /^KOP_Steel_Shd$/, islandIn: around([0.99, 0.9, 0.25], [1.13, 1.0, 0.32]) }),
    { group: 'lamps_head', material: /^KOP_Emissive_Shd$/, box: { min: [-2, -1, 1.5], max: [2, 2, 3] } },
    { group: 'lamps_brake', material: /^KOP_Emissive_Shd$/, box: { min: [-2, -1, -3], max: [2, 2, -1.5] } },
  ],
  // Only the islands renamed above are see-through.
  materials: [
    { match: /^KOP_(Cockpit|Steel|OutCarbonFiber)_Shd$/, edit: (m) => m.setAlphaMode('OPAQUE') },
    // Plain dark lining: its maps are what draw the streaks.
    {
      match: /^KOP_Headliner$/,
      edit: (m) => m.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null)
        .setBaseColorFactor([0.012, 0.012, 0.013, 1]).setMetallicFactor(0).setRoughnessFactor(0.9),
    },
  ],
  simplify: [
    // About 230k triangles of brake discs and calipers, seen only through the spokes.
    { material: /^KOP_DiskBrake_Shd$/, ratio: 0.25, error: 0.002 },
    { material: /^KOP_(Steel|Grills|Base|Seats)_Shd$/, ratio: 0.45, error: 0.0015 },
    { material: /^KOP_Tyre_Shd$/, ratio: 0.4, error: 0.0015 },
    { material: /^KOP_(OutCarbonFiber|InCarbonFiber|Cockpit)_Shd$/, ratio: 0.55, error: 0.001 },
    { material: /^KOP_Rims_Shd$/, ratio: 0.6, error: 0.001 },
  ],
  textures: { size: 1024, sizes: [{ match: /^KOP_Body_Shd$/, size: 2048 }], quality: 80 },
  screenUv: 'planar',
  steeringRake: 6.5,
};
