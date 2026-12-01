// Aston Martin Valkyrie (chiwei, Sketchfab). +Z forward, a scale model in source
// units, left-hand drive. Every part is its own node with a corner in its name. The
// body colours are a baked livery texture. The doors hang on two rig joints and are
// open at rest; the source's animation swings them shut, so they are posed closed.

/** Turns each joint the animation drives to where it stands at `seconds`. */
function poseAt(doc, seconds) {
  for (const animation of doc.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) {
      const sampler = channel.getSampler();
      const times = sampler.getInput();
      let key = 0;
      for (let i = 0; i < times.getCount(); i++) if (times.getElement(i, [])[0] <= seconds) key = i;
      const value = sampler.getOutput().getElement(key, []);
      const node = channel.getTargetNode();
      if (channel.getTargetPath() === 'rotation') node.setRotation(value);
      else if (channel.getTargetPath() === 'translation') node.setTranslation(value);
    }
  }
}

export default {
  source: 'valkyrie.glb',
  forward: '+z',
  up: '+y',
  // Doors closed from 1.9 s to 3.1 s of the source's animation.
  prepare: (doc) => poseAt(doc, 2.5),
  tyres: { node: /\/tyre_[FB]_[LR]\// },
  wheelSplit: 'named',
  groups: [
    { group: 'hub', node: /\/brake_pads_[FB]_[LR]\// },
    { group: 'spin', node: /\/Tires_[FB]_[LR]\// },
    // The display in the wheel shows the game's dash and is turned with the wheel in the game.
    { group: 'screen', node: /\/Steering_Wheel_M\/pingmu\// },
    // The wheel and its paddles.
    { group: 'steering', node: /\/Steering_Wheel\// },
    { group: 'lamps_head', material: /^Lamp_[ms]_t$/, box: { min: [-2, -1, 1.5], max: [2, 2, 3] } },
    { group: 'lamps_brake', material: /^Lamp_[ms]_t$/, box: { min: [-2, -1, -3], max: [2, 2, -1.5] } },
  ],
  textures: { size: 1024, sizes: [{ match: /^Shell_t$/, size: 2048 }], quality: 82 },
  screenUv: 'planar',
  steeringRake: 15,
};
