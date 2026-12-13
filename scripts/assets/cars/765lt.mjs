// McLaren 765LT with windows V2 (Sloftm_Carz, Sketchfab). +Z forward,
// right-hand drive. Numbered materials, with the rims shared with the body.
export default {
  source: '765lt-v2.glb',
  forward: '+z',
  up: '+y',
  tyres: { material: /^Material\.014$/ },
  axles: { material: /^Material\.019$/ },
  wheelSplit: 'quadrant',
  prepare(doc) {
    // No textures. Drop UV seams before simplifying the source's two million faces.
    for (const mesh of doc.getRoot().listMeshes()) for (const part of mesh.listPrimitives()) {
      part.setAttribute('TEXCOORD_0', null);
      part.getAttribute('NORMAL').getArray().fill(0);
    }
  },
  groups: [
    { group: 'spin', material: /^Material\.(014|019)$/ },
    { group: 'hub', material: /^Material\.020$/ },
    { group: 'spin', material: /^Material\.(004|005|012|015|017|018)$/, wheel: { reach: 0.285, side: 0.18 }, rename: 'Alloy' },
    { group: 'steering', islandIn: { min: [-0.52, 0.52, 0.37], max: [-0.13, 0.92, 0.58] } },
    { group: 'mirrors', material: /^Material\.012$/, where: (t) => Math.abs(t.c[0]) > 0.89 && t.c[1] > 0.81 },
    { group: 'lamps_head', material: /^Material\.011$/ },
    { group: 'lamps_brake', material: /^Material\.021$/ },
  ],
  creaseNormals: [{ degrees: 42 }],
  simplify: [
    { material: /^Material\.(001|014|021)$/, ratio: 0.55, error: 0.002 },
    { material: /^Material\.(002|003)$/, ratio: 0.32, error: 0.001 },
    { group: 'spin', ratio: 0.16, error: 0.008 },
    { ratio: 0.08, error: 0.005 },
  ],
  screenQuad: { centre: [0.328, 0.8, -0.8], width: 0.234, height: 0.082, tilt: 12 },
  screenUv: 'planar',
  steeringRake: 11,
};
