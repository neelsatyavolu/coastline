// Mercedes-AMG GT3 (VTX, Sketchfab). Faces +X, already in metres. Parts are merged
// by material across the whole car, so wheels are split by quadrant and the rest
// by region. See car-models.md, "gt3".

/** Cage padding and netting right in front of the driver's eyes (game axes). */
const overDriver = ([x, y, z]) => y > 0.975 && z > -0.19 && z < 0.55 && x > -0.75 && x < 0.34;
/** Close to a hub in the wheel plane and out at the side of the car. */
const atWheel = (t, reach, side) => t.hub.radial < reach && Math.abs(t.g[0]) > side;

export default {
  source: 'gt3.glb',
  forward: '+x',
  up: '+y',
  scale: 1,
  centre: [0, 0],
  // Where the model always had its axles; the spec's toFront is 5 cm shorter.
  axleMid: -0.089,
  tyres: { material: /_Evo_Tyre/ },
  wheelSplit: 'quadrant',
  groups: [
    { group: 'overhead', material: /Interior_Chassis|Interior_Details|WorldGrid/, where: (t) => overDriver(t.g) },
    // The same stand-in material covers the wing mirrors and a dash monitor.
    { group: 'mirrors', material: /^WorldGridMaterial$/, where: (t) => Math.abs(t.g[0]) > 0.75 },
    { group: 'spin', material: /_Evo_(Tyre|Rim|Brake_Disc)/, where: (t) => atWheel(t, 0.45, 0.45) },
    { group: 'hub', material: /_Evo_Caliper/, where: (t) => atWheel(t, 0.45, 0.45) },
    { group: 'spin', material: /^Screws/, where: (t) => atWheel(t, 0.24, 0.72) },
    { group: 'steering', material: /_Evo_Steering_Wheel_Inst$|Normalmap_Steering_Wheel$/ },
    { group: 'screen', material: /_Evo_Cockpit_Screen$/ },
    { group: 'body', material: /_Evo_(Lights|Interactive_Lights)$/, where: (t) => Math.abs(t.g[2]) < 1 },
    { group: 'lamps_head', material: /_Evo_(Lights|Interactive_Lights)$/, where: (t) => t.g[2] < 0 },
    { group: 'lamps_brake', material: /_Evo_(Lights|Interactive_Lights)$/ },
  ],
  // Dense parts seen only up close or through glass.
  simplify: [
    // Painted near-black and seen only down the vents.
    { material: /Engine/, ratio: 0.3, error: 0.006 },
    { material: /Suspension/, ratio: 0.4, error: 0.002 },
    { material: /Interior_Details|Interior_Chassis/, ratio: 0.5, error: 0.0015 },
    { material: /Exterior_Details/, ratio: 0.6, error: 0.0006 },
    // Rims, calipers and the cockpit are seen close: only remove what does not show.
    { material: /_Evo_(Rim|Caliper)/, ratio: 0.65, error: 0.001 },
    { material: /Steering_Wheel|Cockpit_Console/, ratio: 0.7, error: 0.001 },
  ],
  textures: { size: 1024, sizes: [{ match: /Livery/, size: 2048 }, { match: /^Net_Share$/, size: 512 }], quality: 80 },
  screenUv: 'source',
  steeringRake: 15.06,
  // Closes a small roof opening that the removed cage padding used to cover.
  overheadCover: { centre: [-0.435, 1.17, 0.19], radius: 0.038 },
};
