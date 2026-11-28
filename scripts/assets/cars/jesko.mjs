// 2020 Koenigsegg Jesko (Ddiaz Design, Sketchfab). +Z forward, one node per part,
// so wheels split by name: each part goes to the corner nearest its centre.
// See car-models.md, "jesko". Boxes are frame M.

export default {
  source: 'jesko.glb',
  forward: '+z',
  up: '+y',
  scale: 99.913,
  centre: [0, 0],
  tyres: { node: /LOD_A_TYRE_/ },
  wheelSplit: 'named',
  groups: [
    // A camera rig's copy of the bonnet and body, drawn over the real ones.
    { group: 'hidden', node: /BONNETCAM/ },
    // Cabin copies of the door mirror glass, overlapping the outer ones.
    { group: 'hidden', node: /INT_MIRROR_GLASS/ },
    { group: 'spin', node: /LOD_A_(TYRE|WHEEL|ROTOR)_/ },
    { group: 'hub', node: /BRAKE_CALIPER_(FRONT|REAR)_(LEFT|RIGHT)/ },
    { group: 'mirrors', node: /LOD_A_MIRROR_GLASS_(LEFT|RIGHT)_mm_ext/ },
    // The dials behind the wheel show the game's dash; the centre screen keeps its picture.
    { group: 'screen', node: /INT_LED_EMISSIVE_mm_int/, box: { min: [0.2, 0.73, -1], max: [0.42, 0.86, 1] } },
    { group: 'steering', node: /INT_STEERING_WHEEL/ },
    { group: 'lamps_brake', node: /BRAKES_(LEFT|RIGHT)_mm_lights/ },
    { group: 'lamps_head', material: /mm_lights1$/, box: { min: [-2, -1, 1.4], max: [2, 2, 3] } },
  ],
  textures: { size: 1024, quality: 80 },
  screenUv: 'planar',
  steeringRake: 14.7,
};
