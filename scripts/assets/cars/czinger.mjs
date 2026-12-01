// 2021 Czinger 21C (kevin, Sketchfab). +Z forward, in metres, one mesh per material
// for the body and one wheel mesh per corner; the wheels' carbon and the calipers
// span all four corners, so wheels split by quadrant. The driver sits in the middle,
// so the yoke and its display are on the centre line. Boxes are frame M.

/** The same box on the other side of the car. */
const mirror = ({ min, max }) => ({ min: [-max[0], min[1], min[2]], max: [-min[0], max[1], max[2]] });
const MIRROR_GLASS = { min: [0.975, 0.627, 0.603], max: [1.186, 0.747, 0.721] };

export default {
  source: 'czinger.glb',
  forward: '+z',
  up: '+y',
  scale: 1,
  centre: [0, -0.05],
  // Tyre, rim and disc are one material per corner.
  tyres: { material: /Wheel1A_3D_3DWheel1A/ },
  wheelSplit: 'quadrant',
  groups: [
    { group: 'spin', material: /_Wheel1A_3D/ },
    { group: 'hub', material: /_Callipers/ },
    // The yoke with its buttons; the dash ahead of it stays put.
    {
      group: 'steering', material: /InteriorA|Carbon1M?_Material|TexturedA/,
      islandIn: { min: [-0.17, 0.44, 0.44], max: [0.17, 0.72, 0.61] },
    },
    // The display just ahead of the yoke shows the game's dash.
    { group: 'screen', material: /InteriorA/, islandIn: { min: [-0.1, 0.59, 0.64], max: [0.1, 0.69, 0.68] } },
    { group: 'mirrors', material: /Coloured_Material/, islandIn: MIRROR_GLASS },
    { group: 'mirrors', material: /Coloured_Material/, islandIn: mirror(MIRROR_GLASS) },
    { group: 'lamps_head', material: /LightEmissiveA/, box: { min: [-2, -1, 1], max: [2, 2, 3] } },
    { group: 'lamps_brake', material: /LightEmissiveA/, box: { min: [-2, -1, -3], max: [2, 2, -1] } },
  ],
  // The four wheels are 146k of 399k triangles.
  simplify: [{ material: /_Wheel1A_3D_3DWheel1A/, ratio: 0.55, error: 0.001 }],
  textures: { size: 1024, quality: 80 },
  screenUv: 'planar',
  steeringRake: 15,
};
