// Rimac Nevera R (vecarz, Sketchfab). +Z forward, one mesh per material for the
// body and one wheel mesh per corner. See car-models.md, "nevera".

export default {
  source: 'nevera.glb',
  forward: '+z',
  up: '+y',
  scale: 98.677,
  centre: [0, -0.0007],
  // Tyre, rim and disc are one material per corner.
  tyres: { material: /Wheel1A_3D_3DWheel1A/ },
  wheelSplit: 'named',
  groups: [
    { group: 'spin', material: /Wheel1A_3D_3DWheel1A/ },
    { group: 'hub', material: /Calliper/ },
    {
      group: 'steering', material: /InteriorA|motteed_int|grey_Mot_Int|Paint_Material/,
      islandIn: { min: [0.2, 0.62, 0.18], max: [0.56, 0.95, 0.33] },
    },
    // The instrument cluster behind the wheel shows the game's dash; the centre screen keeps its picture.
    { group: 'screen', material: /^emiss_int$/, box: { min: [0.2, 0.74, -1], max: [0.56, 0.9, 1] } },
    {
      group: 'mirrors', material: /Coloured_Material1/,
      islandIn: { min: [0.9, 0.86, 0.34], max: [1.08, 0.98, 0.42] },
      where: (t) => t.island.triangles < 200,
    },
    {
      group: 'mirrors', material: /Coloured_Material1/,
      islandIn: { min: [-1.08, 0.86, 0.34], max: [-0.9, 0.98, 0.42] },
      where: (t) => t.island.triangles < 200,
    },
    { group: 'lamps_head', material: /LightA_Material/, box: { min: [-2, -1, 1], max: [2, 2, 3] } },
    { group: 'lamps_brake', material: /LightA_Material/, box: { min: [-2, -1, -3], max: [2, 2, -1] } },
  ],
  textures: { size: 1024, quality: 80 },
  screenUv: 'planar',
  steeringRake: 13.1,
};
