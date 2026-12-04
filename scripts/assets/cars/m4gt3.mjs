// BMW M4 GT3 (vecarz, Sketchfab). Faces +Z in metres, a node per part under seven
// shared materials, and a named set of nodes per wheel. About 2.5 million triangles.

/** Panes seen through: the windscreen and side and rear windows. */
const WINDOWS = /Glass-(Windshield|RearWindow|SideWindow|SideWindowRear|RearWindowVents)_n3d/;
/** Clear covers over the lamps. */
const LENSES = /Glass-(HeadLightCovers|HeadLightGlass|FogLightGlass|TailLightCenterCover|TailLightRightCover)_n3d/;

export default {
  source: 'm4gt3.glb',
  forward: '+z',
  up: '+y',
  tyres: { material: /^TIRE$/ },
  wheelSplit: 'named',
  corners: { FL: /_LF_/, FR: /_RF_/, RL: /_LR_/, RR: /_RR_/ },
  groups: [
    { group: 'hub', node: /_Caliper_/ },
    { group: 'spin', node: /\/(Tire|Wheel)_(LF|RF|LR|RR)_/ },
    { group: 'steering', node: /Inside-SteeringWheel/ },
    // The display behind the wheel shows the game's dash.
    { group: 'screen', node: /Interior-Gauges_/ },
    { group: 'mirrors', node: /Body-(Mirror|WingMirror)_/ },
    { group: 'body', node: WINDOWS, rename: 'WINDOWS' },
    { group: 'body', node: LENSES, rename: 'LENSES' },
    { group: 'lamps_head', node: /Glass-HeadLights_n3d/ },
    { group: 'lamps_brake', node: /Glass-(TailLight|TailLightCenter)_n3d/ },
  ],
  simplify: [
    { node: /\/Wheel_.._/, ratio: 0.07, error: 0.015 },
    { node: /\/Tire_/, ratio: 1 },
    { node: /Inside-SteeringWheel/, ratio: 0.16, error: 0.004 },
    { node: WINDOWS, ratio: 0.8, error: 0.0008 },
    { material: /^BODY$/, ratio: 0.17, error: 0.006 },
    { material: /^GLASS$/, ratio: 0.16, error: 0.005 },
    { material: /^FLOOR$/, ratio: 0.12, error: 0.012 },
    { material: /^INSIDE$/, ratio: 0.06, error: 0.015 },
    { material: /^INTERIOR$/, ratio: 0.12, error: 0.012 },
  ],
  textures: { size: 1024, sizes: [{ match: /^BODY$/, size: 2048 }, { match: /^TIRE$/, size: 512 }], quality: 82 },
  screenUv: 'planar',
  steeringRake: 15,
};
