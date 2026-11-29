// Reads a source car into flat parts in frame M: metres, the source's own axes,
// centred on the car (M = scale * (world - centre)), as in car-models.md.
import { Primitive } from '@gltf-transform/core';
import { transformPrimitive } from '@gltf-transform/functions';

const AXES = { x: 0, y: 1, z: 2 };

/** '+z' -> [0, 0, 1]. */
export function axis(name) {
  const match = /^([+-])([xyz])$/.exec(name ?? '');
  if (!match) throw new Error(`Axis must be one of +x -x +y -y +z -z, not "${name}"`);
  const out = [0, 0, 0];
  out[AXES[match[2]]] = match[1] === '+' ? 1 : -1;
  return out;
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * Column-major rotation from M to the game's orientation: rows are the source
 * directions of the game's +X (right), +Y (up) and +Z (back).
 */
export function orientation(forward, up) {
  const f = axis(forward);
  const u = axis(up);
  if (Math.abs(f[0] * u[0] + f[1] * u[1] + f[2] * u[2]) > 0) throw new Error('forward and up must differ');
  const r = cross(f, u);
  const rows = [r, u, f.map((v) => -v)];
  const m = new Array(16).fill(0);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) m[col * 4 + row] = rows[row][col];
  m[15] = 1;
  return m;
}

export const rotate = (m, [x, y, z]) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

/** A deep copy, so nodes that share accessors can be transformed independently. */
export function detach(primitive) {
  const copy = primitive.clone();
  for (const semantic of copy.listSemantics()) copy.setAttribute(semantic, copy.getAttribute(semantic).clone());
  if (copy.getIndices()) copy.setIndices(copy.getIndices().clone());
  return copy;
}

/** Attributes no material reads, and vertex colours, which three.js multiplies in. */
const unused = (semantic, keepColours) =>
  /^(JOINTS|WEIGHTS)_/.test(semantic) || /^TEXCOORD_([2-9]|\d\d)/.test(semantic)
  || (!keepColours && /^COLOR_/.test(semantic));

/**
 * Every triangle primitive in the scene, at its world position. Walks the whole
 * tree, so meshes parented under unused skin joints are kept (flatten() loses them).
 */
export function readParts(doc, { keepColours = false } = {}) {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const parts = [];
  let skipped = 0;
  const buffer = root.listBuffers()[0];
  const walk = (node, path) => {
    const here = [...path, node.getName()];
    const mesh = node.getMesh();
    if (mesh) {
      for (const primitive of mesh.listPrimitives()) {
        if (primitive.getMode() !== Primitive.Mode.TRIANGLES) { skipped++; continue; }
        const copy = detach(primitive);
        for (const semantic of copy.listSemantics()) if (unused(semantic, keepColours)) copy.setAttribute(semantic, null);
        if (!copy.getIndices()) {
          const count = copy.getAttribute('POSITION').getCount();
          copy.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buffer)
            .setArray(Uint32Array.from({ length: count }, (_, i) => i)));
        }
        transformPrimitive(copy, node.getWorldMatrix());
        parts.push({ primitive: copy, material: copy.getMaterial()?.getName() ?? '', path: here.join('/') });
      }
    }
    for (const child of node.listChildren()) walk(child, here);
  };
  for (const node of scene.listChildren()) walk(node, []);
  for (const skin of root.listSkins()) skin.dispose();
  return { parts, skipped };
}

export function boundsOf(primitives) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const e = [0, 0, 0];
  for (const primitive of primitives) {
    const position = primitive.getAttribute('POSITION');
    for (let i = 0; i < position.getCount(); i++) {
      position.getElement(i, e);
      for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], e[a]); max[a] = Math.max(max[a], e[a]); }
    }
  }
  return { min, max };
}

/**
 * Scales and centres every part into frame M. `length` (metres) sets the scale
 * from the extent along the forward axis unless `scale` is given; `centre` is the
 * source point [a, b] on the two horizontal axes (in x, y, z order) that becomes
 * the origin, by default the middle of the bounds. `yaw` (degrees about +y) first
 * turns a source that sits askew onto its axes, and `roll` (degrees about +z) then
 * levels one that leans.
 */
export function toFrameM(parts, { forward, up, scale, length, centre, yaw = 0, roll = 0, flipNormals = false }) {
  if (flipNormals) for (const { primitive } of parts) {
    const normal = primitive.getAttribute('NORMAL');
    if (normal) normal.setArray(normal.getArray().map((v) => -v));
  }
  if (yaw) {
    const [c, n] = [Math.cos((yaw * Math.PI) / 180), Math.sin((yaw * Math.PI) / 180)];
    for (const part of parts) transformPrimitive(part.primitive, [c, 0, -n, 0, 0, 1, 0, 0, n, 0, c, 0, 0, 0, 0, 1]);
  }
  if (roll) {
    const [c, n] = [Math.cos((roll * Math.PI) / 180), Math.sin((roll * Math.PI) / 180)];
    for (const part of parts) transformPrimitive(part.primitive, [c, n, 0, 0, -n, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }
  const box = boundsOf(parts.map((p) => p.primitive));
  const f = AXES[forward[1]];
  const u = AXES[up[1]];
  const s = scale ?? length / (box.max[f] - box.min[f]);
  if (!Number.isFinite(s) || s <= 0) throw new Error('Give the car a real `length` in metres or a `scale`');
  const flat = [0, 1, 2].filter((a) => a !== u);
  const origin = [0, 0, 0];
  flat.forEach((a, i) => { origin[a] = centre?.[i] ?? (box.min[a] + box.max[a]) / 2; });
  const matrix = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -s * origin[0], -s * origin[1], -s * origin[2], 1];
  for (const part of parts) transformPrimitive(part.primitive, matrix);
  return { scale: s, origin };
}
