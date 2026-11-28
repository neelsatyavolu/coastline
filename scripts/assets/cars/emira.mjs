// 2022 Lotus Emira V6 (Ddiaz Design, Sketchfab). Faces +Z, one named group of
// meshes per wheel. See car-models.md.

export default {
  source: 'emira.glb',
  forward: '+z',
  up: '+y',
  centre: [0, 0],
  tyres: { material: /Wheel2A_Material/ },
  wheelSplit: 'named',
  corners: { FL: /3DWheel Front L/, FR: /3DWheel Front R/, RL: /3DWheel Rear L/, RR: /3DWheel Rear R/ },
  groups: [
    { group: 'spin', material: /Wheel2A_Material/ },
    { group: 'spin', node: /SM_(Hub|Disk)_[LR]_/ },
    { group: 'hub', node: /SM_Brake_(FL|FR|RL|RR)_/ },
    { group: 'steering', node: /ANC_SteeringWheel_/ },
    // The central display.
    { group: 'screen', material: /Details_INT1/, islandIn: { min: [-0.18, 0.7, 0.47], max: [0.11, 0.84, 0.52] } },
    { group: 'mirrors', material: /Details_MAT1$/, node: /ANC_Door_[LR]_09_/ },
    { group: 'lamps_head', material: /MAT_Lights1/, where: (t) => t.c[2] > 1 },
    { group: 'lamps_brake', material: /MAT_Lights1/, where: (t) => t.c[2] < -1 },
  ],
  // The calipers were authored glowing.
  materials: [{ match: /MAT_Brake1/, edit: (m) => m.setEmissiveFactor([0, 0, 0]).setEmissiveTexture(null) }],
  textures: { size: 512, quality: 85 },
  // The cluster's own fixed "0 N" picture is covered by a live display.
  screenQuad: { centre: [-0.315, 0.795, -0.714], width: 0.25, height: 0.075, tilt: 22 },
  screenUv: 'planar',
  steeringRake: 15.8,
};
