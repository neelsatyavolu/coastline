// Sorts every source triangle into an output group by the car's rules.
import { cornerOf, smallestAxis } from '../../../src/car/modelGeometry.ts';
import { rotate } from './source.mjs';

export const GROUPS = new Set([
  'body', 'spin', 'hub', 'steering', 'screen', 'mirrors', 'lamps_head', 'lamps_brake', 'overhead', 'hidden',
]);
const WHEEL_GROUPS = new Set(['spin', 'hub']);

/** Triangle index triples and centres of a part, in frame M. */
export function trianglesOf(primitive) {
  const position = primitive.getAttribute('POSITION');
  const indices = primitive.getIndices().getArray();
  const count = indices.length / 3;
  const centres = new Float64Array(count * 3);
  const e = [0, 0, 0];
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      position.getElement(indices[t * 3 + k], e);
      for (let a = 0; a < 3; a++) centres[t * 3 + a] += e[a] / 3;
    }
  }
  return { indices, count, centres };
}

/** Connected pieces of a part, welding vertices that share a position (to 0.1 mm). */
export function islandsOf(primitive, { indices, count }) {
  const position = primitive.getAttribute('POSITION');
  const e = [0, 0, 0];
  const weld = new Map();
  const vertexKey = new Int32Array(position.getCount());
  for (let i = 0; i < position.getCount(); i++) {
    position.getElement(i, e);
    const key = `${Math.round(e[0] * 1e4)},${Math.round(e[1] * 1e4)},${Math.round(e[2] * 1e4)}`;
    if (!weld.has(key)) weld.set(key, weld.size);
    vertexKey[i] = weld.get(key);
  }
  const parent = Int32Array.from({ length: weld.size }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let t = 0; t < count; t++) {
    const a = find(vertexKey[indices[t * 3]]);
    for (let k = 1; k < 3; k++) {
      const b = find(vertexKey[indices[t * 3 + k]]);
      if (a !== b) parent[b] = a;
    }
  }
  const islandOf = new Int32Array(count);
  const boxes = new Map();
  for (let t = 0; t < count; t++) {
    const id = find(vertexKey[indices[t * 3]]);
    islandOf[t] = id;
    let box = boxes.get(id);
    if (!box) boxes.set(id, (box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], triangles: 0 }));
    box.triangles++;
    for (let k = 0; k < 3; k++) {
      position.getElement(indices[t * 3 + k], e);
      for (let a = 0; a < 3; a++) { box.min[a] = Math.min(box.min[a], e[a]); box.max[a] = Math.max(box.max[a], e[a]); }
    }
  }
  for (const box of boxes.values()) box.centre = box.min.map((v, a) => (v + box.max[a]) / 2);
  return { islandOf, boxes };
}

const inside = (p, { min, max }) => p.every((v, a) => v >= min[a] && v <= max[a]);
const boxInside = (inner, outer) => inside(inner.min, outer) && inside(inner.max, outer);

/**
 * Hubs from the triangles the `tyres` rule picks: centre and radius per corner,
 * and the axle (game orientation) from the shape of the tyre.
 */
export function findHubs(parts, rule, rotation) {
  const points = { FL: [], FR: [], RL: [], RR: [] };
  const e = [0, 0, 0];
  for (const part of parts) {
    if (!matchesPart(rule, part)) continue;
    const tris = part.triangles ??= trianglesOf(part.primitive);
    const position = part.primitive.getAttribute('POSITION');
    for (let t = 0; t < tris.count; t++) {
      const c = [tris.centres[t * 3], tris.centres[t * 3 + 1], tris.centres[t * 3 + 2]];
      if (rule.box && !inside(c, rule.box)) continue;
      const key = cornerOf(rotate(rotation, c));
      for (let k = 0; k < 3; k++) {
        position.getElement(tris.indices[t * 3 + k], e);
        points[key].push(rotate(rotation, e));
      }
    }
  }
  const hubs = {};
  for (const [key, list] of Object.entries(points)) {
    if (list.length < 30) throw new Error(`The tyres rule found no ${key} tyre (${list.length} vertices)`);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const p of list) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], p[a]); max[a] = Math.max(max[a], p[a]); }
    const axle = smallestAxis(list);
    if (axle[0] < 0) axle.forEach((v, a) => { axle[a] = -v; });
    hubs[key] = { centre: min.map((v, a) => (v + max[a]) / 2), radius: (max[1] - min[1]) / 2, axle, bottom: min[1] };
  }
  return hubs;
}

export function matchesPart(rule, part) {
  if (rule.material && !rule.material.test(part.material)) return false;
  if (rule.node && !rule.node.test(part.path)) return false;
  return true;
}

/** The hub nearest a point (game orientation), with distances in the wheel plane and along the axle. */
function nearestHub(hubs, g) {
  let best = null;
  for (const [corner, hub] of Object.entries(hubs)) {
    const d = [g[0] - hub.centre[0], g[1] - hub.centre[1], g[2] - hub.centre[2]];
    const along = d[0] * hub.axle[0] + d[1] * hub.axle[1] + d[2] * hub.axle[2];
    const radial = Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - along ** 2));
    const distance = Math.hypot(...d);
    if (!best || distance < best.distance) best = { corner, radius: hub.radius, radial, along, distance };
  }
  return best;
}

/**
 * Decides a group for each triangle. Rules are tried in order; the first whose
 * tests all pass wins, and triangles no rule takes go to `body`.
 */
export function classify(parts, config, hubs, rotation) {
  const slices = new Map();
  const add = (group, part, t, rename) => {
    const key = `${group}\u0000${parts.indexOf(part)}\u0000${rename ?? ''}`;
    let slice = slices.get(key);
    if (!slice) slices.set(key, (slice = { group, part, rename, triangles: [] }));
    slice.triangles.push(t);
  };
  const split = config.wheelSplit;
  for (const part of parts) {
    const rules = config.groups.filter((rule) => matchesPart(rule, part));
    const tris = part.triangles ??= trianglesOf(part.primitive);
    const geometric = rules.some((r) => r.box || r.islandIn || r.wheel || r.where || WHEEL_GROUPS.has(r.group));
    if (!geometric) {
      const group = rules[0]?.group ?? 'body';
      for (let t = 0; t < tris.count; t++) add(group, part, t, rules[0]?.rename);
      continue;
    }
    let islands = null;
    let partCentre = null;
    const islandBox = (t) => (islands ??= islandsOf(part.primitive, tris)).boxes.get(islands.islandOf[t]);
    for (let t = 0; t < tris.count; t++) {
      const c = [tris.centres[t * 3], tris.centres[t * 3 + 1], tris.centres[t * 3 + 2]];
      const g = rotate(rotation, c);
      const context = {
        c, g, material: part.material, path: part.path,
        get island() { return islandBox(t); },
        get hub() { return nearestHub(hubs, g); },
        get islandHub() { return nearestHub(hubs, rotate(rotation, islandBox(t).centre)); },
      };
      let chosen = 'body';
      let rename;
      for (const rule of rules) {
        if (rule.box && !inside(c, rule.box)) continue;
        if (rule.islandIn && !boxInside(islandBox(t), rule.islandIn)) continue;
        if (rule.wheel) {
          const hub = rule.wheel.island ? context.islandHub : context.hub;
          if (hub.radial > rule.wheel.reach || Math.abs(hub.along) > (rule.wheel.side ?? 0.3)) continue;
        }
        if (rule.where && !rule.where(context)) continue;
        if (WHEEL_GROUPS.has(rule.group)) {
          const corner = cornerFor(split, config.corners, part, context, () =>
            (partCentre ??= rotate(rotation, centreOfPart(part.primitive))));
          if (!corner) continue;
          chosen = `${rule.group}_${corner}`;
        } else {
          chosen = rule.group;
        }
        rename = rule.rename;
        break;
      }
      add(chosen, part, t, rename);
    }
  }
  return [...slices.values()];
}

function centreOfPart(primitive) {
  const position = primitive.getAttribute('POSITION');
  const min = position.getMin([]);
  const max = position.getMax([]);
  return min.map((v, a) => (v + max[a]) / 2);
}

/** Which wheel a spin or hub triangle belongs to, or null to let later rules try. */
function cornerFor(split, corners, part, context, partCentre) {
  if (split === 'quadrant') return cornerOf(context.g);
  if (split === 'named') {
    if (corners) {
      const named = Object.entries(corners).find(([, pattern]) => pattern.test(part.path));
      return named ? named[0] : null;
    }
    return cornerOf(partCentre());
  }
  if (split === 'cylinder') {
    const hub = context.hub;
    return hub.radial <= hub.radius * 1.15 && Math.abs(hub.along) <= 0.3 ? hub.corner : null;
  }
  throw new Error(`wheelSplit must be named, quadrant or cylinder, not "${split}"`);
}
