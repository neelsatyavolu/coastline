// McLaren 720s Spider (Mpgs Studios, Sketchfab). Faces +Z, left-hand drive.
const wheelParts = /^(Tire|11_Break_Disc)/;

export default {
  forward: '+z',
  up: '+y',
  tyres: { material: /^Tire$/ },
  wheelSplit: 'quadrant',
  prepare(doc) {
    // The source has no textures. Removing UV seams lets the wheel spokes simplify.
    for (const mesh of doc.getRoot().listMeshes()) for (const part of mesh.listPrimitives()) {
      part.setAttribute('TEXCOORD_0', null);
      // Hard seams on every face of the tread and discs block simplification.
      if (wheelParts.test(part.getMaterial().getName())) part.getAttribute('NORMAL')?.getArray().fill(0);
    }
  },
  groups: [
    { group: 'spin', material: wheelParts },
    { group: 'spin', material: /^Carbon_Fiber_Procedural$/, wheel: { reach: 0.28, side: 0.17 }, rename: 'Alloy' },
    { group: 'hub', material: /^Car_leather_red/, where: (t) => Math.abs(t.c[0]) > 0.78 },
    { group: 'steering', material: /^Car_plastic_dark$/, islandIn: { min: [0.16, 0.52, 0.47], max: [0.53, 0.88, 0.63] } },
    { group: 'mirrors', material: /^mirrors$/ },
    { group: 'lamps_head', material: /^Car_windshield_glass\.004$/ },
    { group: 'lamps_brake', material: /^(Red_car_lights_glass|Car_windshield_glass\.001)$/ },
  ],
  creaseNormals: [{ material: wheelParts, degrees: 42 }],
  simplify: [
    { material: /^Car_Paint$/, ratio: 0.29, error: 0.001 },
    { material: /^Glass$/, ratio: 0.38, error: 0.001 },
    { group: 'spin', ratio: 0.11, error: 0.009 },
    { ratio: 0.12, error: 0.004 },
  ],
  materials: [
    { match: /^Car_windshield_glass\.001$/, edit: (m) => m.setBaseColorFactor([0.45, 0.004, 0.002, 1]) },
  ],
  screenQuad: { centre: [-0.356, 0.76, -1.005], width: 0.258, height: 0.096 },
  screenUv: 'planar',
  steeringRake: 13,
};
