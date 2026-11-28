// Police cruiser (Mateusz Woliński, Sketchfab, CC BY 4.0). A Crown Victoria style
// sedan, +Z forward, every mesh parented under unused rig joints, lamps painted into
// the body texture. Not drivable: it has no spec, so the length and centre come from
// the survey (car-models.md, "police_cruiser"). Boxes are frame M (+X driver's left).

const within = (v, lo, hi) => v >= lo && v <= hi;
const HEAD = (t) => within(Math.abs(t.c[0]), 0.44, 0.88) && within(t.c[1], 0.59, 0.74) && t.c[2] > 1.9;
const TAIL = (t) => within(Math.abs(t.c[0]), 0.56, 0.9) && within(t.c[1], 0.66, 0.96) && t.c[2] < -1.9;

export default {
  source: 'police_cruiser.glb',
  forward: '+z',
  up: '+y',
  scale: 0.80249,
  centre: [-0.4358, -0.083],
  axleMid: 0,
  tyres: { node: /CrownVic\.Wheel\.(Ft|Bk)\.(L|R)/ },
  wheelSplit: 'named',
  corners: {
    FL: /CrownVic\.Wheel(Brake)?\.Ft\.L/, FR: /CrownVic\.Wheel(Brake)?\.Ft\.R/,
    RL: /CrownVic\.Wheel(Brake)?\.Bk\.L/, RR: /CrownVic\.Wheel(Brake)?\.Bk\.R/,
  },
  groups: [
    { group: 'spin', node: /CrownVic\.Wheel(Brake)?\./ },
    { group: 'lamps_head', material: /^body$/, where: HEAD },
    { group: 'lamps_brake', material: /^body$/, where: TAIL },
    // Red lens on the car's left, blue on its right: each half flashes on its own.
    { group: 'body', material: /^roof_light/, where: (t) => t.c[0] > 0, rename: 'bar_red' },
    { group: 'body', material: /^roof_light/, where: (t) => t.c[0] <= 0, rename: 'bar_blue' },
  ],
  simplify: [
    { group: 'spin', ratio: 0.07, error: 0.01 },
    { material: /^body$/, group: 'body', ratio: 0.3, error: 0.002 },
    { material: /^roof_light/, ratio: 0.4, error: 0.003 },
  ],
  textures: { size: 1024, sizes: [{ match: /^body$/, size: 2048 }], quality: 80 },
  budget: 60000,
};
