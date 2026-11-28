// 2025 Aston Martin Vanquish Volante (SIU Car Garage, Sketchfab). Faces +Z, merged by
// material across all four wheels, so wheels are split by quadrant. See car-models.md.

/** The wheel, its paddles and boss: separate pieces inside this box (frame M). */
const WHEEL_BOX = { min: [0.18, 0.65, -0.03], max: [0.57, 1.02, 0.24] };

/** The driver's sun visor and its warning label (frame M). */
const VISOR_BOX = { min: [0.1, 1.155, -0.13], max: [0.54, 1.21, 0.05] };

export default {
  source: 'vanquish.glb',
  forward: '+z',
  up: '+y',
  centre: [0, -0.019],
  tyres: { material: /^Tire$/ },
  wheelSplit: 'quadrant',
  // The tyre's vertices are bunched unevenly, which reads as 4 degrees of camber and
  // toe; the rim shows the true axle (1 degree of camber).
  axles: { material: /^rim_(silver|almi)$/ },
  // Two near identical rim silvers on four wheels cost four draws more than one.
  merge: [{ from: /^rim_almi$/, to: 'rim_silver' }],
  groups: [
    // A two-triangle badge on each caliper, hidden by the spokes: four draws saved.
    { group: 'hidden', material: /^CalipersCombinedBadge$/ },
    // Two blocks that stand 9 cm proud of the number plate and cover its lettering.
    { group: 'hidden', material: /^Coloured_Grey$/, islandIn: { min: [-0.28, 0.39, -2.44], max: [0.28, 0.53, -2.29] } },
    // The visor hangs across the top of the windscreen: out of the way in the cockpit.
    { group: 'hidden', material: /^Textured_Geo$/, islandIn: VISOR_BOX },
    { group: 'overhead', material: /^Interior_Geo$/, islandIn: VISOR_BOX },
    { group: 'spin', material: /^(Tire|rim_almi|rim_silver|rim_brake_disc|material)$/ },
    { group: 'hub', material: /^Caliper/ },
    { group: 'steering', material: /^(Interior_Geo|Carbon1M_Geo|Base_Geo|Badge_Geo)$/, islandIn: WHEEL_BOX },
    // The central display.
    { group: 'screen', material: /^Interior_Geo$/, islandIn: { min: [-0.14, 0.68, 0.12], max: [0.14, 0.79, 0.22] } },
    { group: 'mirrors', material: /^Coloured_chrome$/, where: (t) => Math.abs(t.c[0]) > 0.86 },
    { group: 'lamps_head', material: /^Light_Geo$/, where: (t) => t.c[2] > 1.5 },
    { group: 'lamps_brake', material: /^Light_Red_Geo$/ },
  ],
  simplify: [
    // Dark, and seen only through the grilles.
    { material: /^Engine_Geo$/, ratio: 0.3, error: 0.004 },
    { material: /^Coloured_Grey$/, ratio: 0.6, error: 0.001 },
    { material: /^Interior_Geo$/, group: 'body', ratio: 0.75, error: 0.0008 },
    { material: /^Carbon1_Geo$/, ratio: 0.75, error: 0.0006 },
    { material: /^(material|Base_Geo|GrilleNoAlpha1_Geo)$/, ratio: 0.7, error: 0.0008 },
  ],
  textures: { size: 512, quality: 82 },
  // The cluster behind the wheel has no face of its own to draw on: a display is added there.
  screenQuad: { centre: [-0.372, 0.885, -0.272], width: 0.27, height: 0.085, tilt: 15 },
  screenUv: 'planar',
  steeringRake: 12.9,
};
