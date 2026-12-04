// Oracle Red Bull RB19 (Redgrund, Sketchfab). Faces +Z, about two thirds size. The
// whole car is one baked material, so the tyres are cut out of it by shape first.
import { islandsOf, trianglesOf } from '../car/select.mjs';

/** Source units: the hubs' height and their places along the car, and the tyre. */
const HUB_Y = 0.254;
const HUB_Z = [1.378, -1.014];
const TYRE = { inner: 0.175, side: 0.37 };

/** Moves the tyre triangles into a material of their own, named `Tyre`. */
function splitTyres(doc) {
  const buffer = doc.getRoot().listBuffers()[0];
  let rubber = null;
  const done = new Set();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || done.has(mesh)) continue;
    done.add(mesh);
    const m = node.getWorldMatrix();
    const world = ([x, y, z]) => [0, 1, 2].map((a) => m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a]);
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      const indices = primitive.getIndices().getArray();
      const triangles = trianglesOf(primitive);
      const { islandOf, boxes } = islandsOf(primitive, triangles);
      /** The tyre pieces are the large rings centred on a hub. */
      const rings = new Set([...boxes].filter(([, box]) => {
        const [p, q] = [world(box.min), world(box.max)];
        const c = p.map((v, a) => (v + q[a]) / 2);
        return Math.abs(c[0]) > TYRE.side && Math.abs(q[1] - p[1]) > 0.4 && Math.abs(q[2] - p[2]) > 0.4
          && HUB_Z.some((z) => Math.hypot(c[1] - HUB_Y, c[2] - z) < 0.03);
      }).map(([id]) => id));
      if (!rings.size) continue;
      const kept = [];
      const tyre = [];
      for (let t = 0; t < triangles.count; t++) {
        const c = world([0, 1, 2].map((a) => triangles.centres[t * 3 + a]));
        const isTyre = rings.has(islandOf[t]) && HUB_Z.some((z) => {
          const r = Math.hypot(c[1] - HUB_Y, c[2] - z);
          return r > TYRE.inner && r < 0.3;
        });
        (isTyre ? tyre : kept).push(indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]);
      }
      if (!tyre.length) continue;
      rubber ??= primitive.getMaterial().clone().setName('Tyre');
      const accessor = (list) => doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(Uint32Array.from(list));
      mesh.addPrimitive(primitive.clone().setMaterial(rubber).setIndices(accessor(tyre)));
      if (kept.length) primitive.setIndices(accessor(kept));
      else primitive.dispose();
    }
  }
}

/** Frame M (metres) scale of the source, and how far out a rolling part starts. */
const SCALE = 5.6 / 3.737;
const OUTBOARD = 0.59;
const innerSide = ({ min, max }) => (min[0] > 0 ? min[0] : max[0] < 0 ? -max[0] : 0);
/** A piece that lies wholly within a wheel, out at the side of the car. */
const inWheel = (t) => {
  const hub = t.islandHub;
  const reach = Math.max(t.island.max[1] - t.island.min[1], t.island.max[2] - t.island.min[2]) / 2;
  return innerSide(t.island) > OUTBOARD && hub.radial + reach <= hub.radius * 1.08;
};
/** Brake ducts and the deflectors over the front tyres: they steer but do not roll. */
const onUpright = (t) => innerSide(t.island) > 0.45 && t.islandHub.radial < 0.5 && t.islandHub.distance < 0.75;

export default {
  source: 'rb19.glb',
  forward: '+z',
  up: '+y',
  prepare: splitTyres,
  tyres: { material: /^Tyre$/ },
  wheelSplit: 'quadrant',
  groups: [
    // The wheel is one flat piece; the game's dash goes on its face.
    { group: 'steering', islandIn: { min: [-0.12, 0.57, 0.48], max: [0.12, 0.73, 0.56] } },
    // The rain light under the rear wing.
    { group: 'lamps_brake', islandIn: { min: [-0.06, 0.36, -2.75], max: [0.06, 0.52, -2.68] } },
    { group: 'spin', material: /^Tyre$/ },
    { group: 'spin', where: inWheel },
    { group: 'hub', where: onUpright },
  ],
  simplify: [{ ratio: 0.42, error: 0.002 }],
  textures: { size: 2048, quality: 82 },
  screenQuad: { centre: [0, 0.66, -0.968], width: 0.11, height: 0.064, tilt: 15 },
  screenUv: 'planar',
  steeringRake: 15,
};
