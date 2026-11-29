// Ferrari 296 GT3 (MattDoesBlender, Sketchfab). The source sits askew, about 37
// degrees off its axes, in metres: turned straight it faces +Z with the real car's
// 2.66 m wheelbase. Materials are numbered, not named. It ships a seated driver,
// whose helmet would sit around the cockpit camera.

/** Brake calipers and the pins beside them, by node. */
const HUB_NODES = /Object_(110|112|114|116|132|134|140|142)(\/|$)/;

export default {
  source: 'f296.glb',
  forward: '+z',
  up: '+y',
  yaw: -37.2,
  // Its right wheels sit 18 mm higher than its left.
  roll: 0.61,
  // Every normal points inwards, against the triangles, which shades the car as chrome.
  flipNormals: true,
  scale: 1,
  tyres: { material: /^mat_235$/ },
  wheelSplit: 'quadrant',
  groups: [
    // Helmet, harness, gloves and suit; and the flat blur discs behind the wheels.
    { group: 'hidden', material: /^mat_(74|211|215|216|57)$/ },
    // A second, see-through shell over the whole body, which reads as chrome in the game.
    { group: 'hidden', node: /Object_6(\/|$)/ },
    { group: 'hub', node: HUB_NODES },
    { group: 'spin', material: /^mat_(235|75|36|232)$/ },
    { group: 'steering', material: /^mat_225$/ },
    // The Bosch dash display and the two small screens beside it.
    { group: 'screen', material: /^mat_47$/, islandIn: { min: [-0.1, 0.08, 0.35], max: [0.7, 0.32, 0.95] } },
    { group: 'mirrors', material: /^mat_228$/ },
    { group: 'lamps_head', material: /^AR3DMat/ },
    { group: 'lamps_brake', material: /^mat_50$/ },
    // The cage padding overhead.
    { group: 'overhead', material: /^mat_221$/ },
  ],
  simplify: [
    { material: /^mat_(224|220|236|227|219)$/, ratio: 0.8, error: 0.001 },
  ],
  // The cage and trim are bare mirrors in the source and glare in the cockpit light.
  materials: [
    {
      match: /grey/,
      edit: (m) => m.setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(0.6)
        .setBaseColorFactor([0.18, 0.18, 0.19, 1]),
    },
  ],
  textures: { size: 1024, sizes: [{ match: /^mat_(235|224|227|232|236)$|grey/, size: 512 }], quality: 82 },
  screenUv: 'planar-each',
  occlusion: { materials: /^mat_|grey|Plastic/, clear: /^Window$|^AR3DMat/ },
  steeringRake: 15,
};
