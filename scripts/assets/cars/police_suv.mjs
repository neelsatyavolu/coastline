// Police SUV (k26_k29, Sketchfab, CC BY 4.0). +Z forward, 3 source units off centre,
// one whole-wheel node per corner. Its window material is opaque in the source, so it
// is made see-through here. Not drivable; see car-models.md, "police_suv". Boxes are
// frame M (+X driver's left).

const within = (v, lo, hi) => v >= lo && v <= hi;
/** The triangle's connected piece lies inside |x| in [x0, x1], y and z in the ranges. */
const piece = (x0, x1, y0, y1, z0, z1) => (t) => {
  const { min, max } = t.island;
  const side = min[0] >= 0 ? 1 : max[0] <= 0 ? -1 : 0;
  if (side === 0) return false;
  const a = Math.min(Math.abs(min[0]), Math.abs(max[0]));
  const b = Math.max(Math.abs(min[0]), Math.abs(max[0]));
  return a >= x0 - 0.02 && b <= x1 + 0.02 && min[1] >= y0 - 0.02 && max[1] <= y1 + 0.02
    && min[2] >= z0 - 0.02 && max[2] <= z1 + 0.02;
};
const HEAD = piece(0.4, 0.89, 0.84, 1.01, 1.71, 2.22);
const TAIL = piece(0.66, 0.86, 0.87, 1.13, -2.34, -1.93);
const BAR = (t) => within(t.island.min[1], 1.6, 1.72) && Math.abs(t.island.centre[0]) < 0.7 && t.island.max[1] < 1.75;

export default {
  source: 'police_suv.glb',
  forward: '+z',
  up: '+y',
  scale: 1.5479,
  centre: [3.0, -0.0832],
  axleMid: 0,
  tyres: { node: /tire main\.00[1-4]/ },
  wheelSplit: 'named',
  corners: { FL: /tire main\.001/, RL: /tire main\.002/, FR: /tire main\.003/, RR: /tire main\.004/ },
  groups: [
    // Floor, pedals and seat bases sit below the window line, out of sight.
    { group: 'hidden', material: /^interior_material$/, where: (t) => t.island.max[1] < 0.95 },
    { group: 'spin', node: /tire main\.00[1-4]/ },
    { group: 'lamps_head', material: /^misc_material\.001$/, where: HEAD },
    { group: 'lamps_brake', material: /^misc_material\.001$/, where: TAIL },
    { group: 'body', material: /^misc_material\.001$/, where: (t) => BAR(t) && t.c[0] > 0, rename: 'bar_red' },
    { group: 'body', material: /^misc_material\.001$/, where: (t) => BAR(t) && t.c[0] <= 0, rename: 'bar_blue' },
  ],
  simplify: [
    { group: 'spin', ratio: 0.08, error: 0.03 },
    { material: /^interior_material$/, ratio: 0.05, error: 0.2 },
    { material: /^body$/, group: 'body', ratio: 0.18, error: 0.012 },
    { material: /^misc_material\.001$/, group: 'body', ratio: 0.2, error: 0.012 },
    { material: /^misc_material\.001$/, ratio: 0.3, error: 0.01 },
    { material: /^transparent_material$/, ratio: 0.3, error: 0.01 },
    { material: /^bar_/, ratio: 0.5, error: 0.004 },
  ],
  materials: [
    { match: /^transparent_material$/, edit: (m) => m.setAlphaMode('BLEND').setAlpha(0.3) },
  ],
  textures: { size: 1024, sizes: [{ match: /^(body|decal)$/, size: 2048 }], quality: 80 },
  // Interior and trim are many small pieces that do not simplify further without holes (owner: up to 70k).
  budget: 70000,
};
