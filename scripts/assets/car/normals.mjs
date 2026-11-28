// Rebuilds a part's normals from its triangles, for a source whose own normals are
// smeared across panel edges and shade as dark shards on glossy paint.
import { unweldPrimitive, weldPrimitive } from '@gltf-transform/functions';

const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
/** Positions this close are one point, to 0.1 mm. */
const keyOf = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;

/**
 * Smooths each corner over the neighbouring triangles that lie within `crease`
 * degrees of its own, weighted by their area, so sharper edges stay sharp.
 */
export function creaseNormals(primitive, crease) {
  unweldPrimitive(primitive);
  const position = primitive.getAttribute('POSITION');
  const corners = Array.from({ length: position.getCount() }, (_, i) => position.getElement(i, []));
  const faces = [];
  const around = new Map();
  for (let t = 0; t < corners.length / 3; t++) {
    const [a, b, c] = corners.slice(t * 3, t * 3 + 3);
    const area = cross(subtract(b, a), subtract(c, a));
    faces.push({ area, direction: unit(area) });
    for (const key of new Set([a, b, c].map(keyOf))) {
      if (!around.has(key)) around.set(key, []);
      around.get(key).push(t);
    }
  }
  const limit = Math.cos((crease * Math.PI) / 180);
  const normals = new Float32Array(corners.length * 3);
  corners.forEach((corner, i) => {
    const own = faces[Math.floor(i / 3)];
    const sum = [0, 0, 0];
    for (const t of around.get(keyOf(corner))) {
      if (dot(faces[t].direction, own.direction) < limit) continue;
      for (let k = 0; k < 3; k++) sum[k] += faces[t].area[k];
    }
    // A triangle with no area has no direction of its own.
    normals.set(Math.hypot(...sum) > 0 ? unit(sum) : [0, 1, 0], i * 3);
  });
  primitive.setAttribute('NORMAL', primitive.getAttribute('NORMAL').clone().setArray(normals));
  weldPrimitive(primitive);
}
