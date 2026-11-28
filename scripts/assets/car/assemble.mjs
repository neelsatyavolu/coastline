// Turns classified triangles into the node layout described in src/car/modelContract.ts.
import {
  compactPrimitive, joinPrimitives, simplifyPrimitive, transformPrimitive, weldPrimitive,
} from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { WHEELS } from '../../../src/car/modelContract.ts';
import { smallestAxis } from '../../../src/car/modelGeometry.ts';
import { boundsOf, detach, rotate } from './source.mjs';
import { matchesPart } from './select.mjs';
import { creaseNormals } from './normals.mjs';

const translation = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const multiply = (a, b) => {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};

/** The source-to-game placement: tyres on y = 0, axle midpoint at z = `axleMid`. */
export function placement(hubs, rotation, axleMid) {
  const floor = Math.min(...WHEELS.map((k) => hubs[k].bottom));
  const mid = (hubs.FL.centre[2] + hubs.FR.centre[2] + hubs.RL.centre[2] + hubs.RR.centre[2]) / 4;
  const shift = [0, -floor, axleMid - mid];
  const placed = Object.fromEntries(WHEELS.map((k) => [k, {
    ...hubs[k], centre: hubs[k].centre.map((v, a) => v + shift[a]),
  }]));
  return { matrix: multiply(translation(shift), rotation), hubs: placed, floor, shift };
}

/**
 * A copy of `material` under another name, made once per name. The extras keep
 * dedup() from merging it back into an otherwise identical material.
 */
function renamed(doc, material, name) {
  const existing = doc.getRoot().listMaterials().find((m) => m.getName() === name);
  return existing ?? material.clone().setName(name).setExtras({ ...material.getExtras(), renamed: name });
}

/** One primitive per slice, with only its triangles, simplified where the config says. */
function cut(doc, slice, config) {
  const simplify = config.simplify ?? [];
  const primitive = detach(slice.part.primitive);
  if (slice.rename) primitive.setMaterial(renamed(doc, primitive.getMaterial(), slice.rename));
  const all = slice.part.triangles.indices;
  const ids = new Uint32Array(slice.triangles.length * 3);
  slice.triangles.forEach((t, i) => { ids[i * 3] = all[t * 3]; ids[i * 3 + 1] = all[t * 3 + 1]; ids[i * 3 + 2] = all[t * 3 + 2]; });
  primitive.setIndices(doc.createAccessor().setType('SCALAR').setArray(ids).setBuffer(doc.getRoot().listBuffers()[0]));
  compactPrimitive(primitive);
  const base = slice.group.replace(/_(FL|FR|RL|RR)$/, '');
  const rule = simplify.find((r) => matchesPart(r, slice.part) && (!r.group || r.group === base || r.group === slice.group));
  if (rule) {
    weldPrimitive(primitive);
    simplifyPrimitive(primitive, {
      simplifier: MeshoptSimplifier, ratio: rule.ratio, error: rule.error ?? 0.001, lockBorder: rule.lockBorder ?? false,
    });
  }
  const smooth = config.creaseNormals?.find((r) => matchesPart(r, slice.part));
  if (smooth) creaseNormals(primitive, smooth.degrees);
  return primitive;
}

function vertices(primitives) {
  const list = [];
  const e = [0, 0, 0];
  for (const p of primitives) {
    const position = p.getAttribute('POSITION');
    for (let i = 0; i < position.getCount(); i++) list.push(position.getElement(i, e).slice());
  }
  return list;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalise = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Maps the dash canvas flat across the screen: u to the right, v upwards. */
function planarUv(doc, primitives) {
  const normal = smallestAxis(vertices(primitives));
  const right = normalise([1 - normal[0] * normal[0], -normal[0] * normal[1], -normal[0] * normal[2]]);
  let up = cross(normal, right);
  if (up[1] < 0) up = up.map((v) => -v);
  const all = vertices(primitives);
  const us = all.map((p) => dot(p, right));
  const vs = all.map((p) => dot(p, up));
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const e = [0, 0, 0];
  for (const p of primitives) {
    const position = p.getAttribute('POSITION');
    const uv = new Float32Array(position.getCount() * 2);
    for (let i = 0; i < position.getCount(); i++) {
      position.getElement(i, e);
      uv[i * 2] = (dot(e, right) - u0) / (u1 - u0 || 1);
      uv[i * 2 + 1] = (dot(e, up) - v0) / (v1 - v0 || 1);
    }
    p.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv).setBuffer(doc.getRoot().listBuffers()[0]));
  }
}

const BLACK_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64',
);

/** A display for a model without one: a quad facing the driver, in game axes. */
function screenQuad(doc, { centre: [x, y, z], width, height, tilt = 0 }) {
  const buffer = doc.getRoot().listBuffers()[0];
  const lean = (tilt * Math.PI) / 180;
  const [dy, dz] = [(Math.cos(lean) * height) / 2, (-Math.sin(lean) * height) / 2];
  const w = width / 2;
  const position = [x - w, y - dy, z - dz, x + w, y - dy, z - dz, x + w, y + dy, z + dz, x - w, y + dy, z + dz];
  const normal = [0, Math.sin(lean), Math.cos(lean)];
  // The game draws its own canvas here; a one pixel map keeps the UVs through pruning.
  const map = doc.createTexture('screen_quad').setMimeType('image/png').setImage(BLACK_PIXEL);
  const material = doc.createMaterial('screen_quad').setBaseColorTexture(map);
  const attribute = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', attribute('VEC3', new Float32Array(position)))
    .setAttribute('NORMAL', attribute('VEC3', new Float32Array([...normal, ...normal, ...normal, ...normal])))
    .setIndices(attribute('SCALAR', new Uint32Array([0, 1, 2, 0, 2, 3])));
}

/** A downward-facing disc that fills a hole left when `overhead` is hidden. */
function coverDisc(doc, radius) {
  const buffer = doc.getRoot().listBuffers()[0];
  const segments = 20;
  const position = [0, 0, 0];
  const normal = [0, -1, 0];
  const index = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    position.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
    normal.push(0, -1, 0);
    index.push(0, 1 + i, 1 + ((i + 1) % segments));
  }
  const material = doc.createMaterial('overhead_cover').setBaseColorFactor([0.002, 0.002, 0.0025, 1]).setRoughnessFactor(1).setMetallicFactor(0);
  return doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(position)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(normal)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(index)).setBuffer(buffer));
}

const signature = (p) => `${p.getMaterial()?.getName()}|${p.listSemantics().sort().map((s) => {
  const a = p.getAttribute(s);
  return `${s}:${a.getType()}:${a.getComponentType()}${a.getNormalized() ? 'n' : ''}`;
}).join()}`;

function meshFor(doc, name, primitives) {
  const mesh = doc.createMesh(name);
  const bySignature = new Map();
  for (const p of primitives) {
    const key = signature(p);
    if (!bySignature.has(key)) bySignature.set(key, []);
    bySignature.get(key).push(p);
  }
  for (const same of bySignature.values()) mesh.addPrimitive(same.length > 1 ? joinPrimitives(same) : same[0]);
  return mesh;
}

/**
 * Builds the output tree on a fresh scene. Returns facts for the build log.
 */
export function assemble(doc, scene, slices, place, config) {
  const groups = new Map();
  for (const slice of slices) {
    if (slice.group === 'hidden') continue;
    const primitive = cut(doc, slice, config);
    if (primitive.getIndices().getCount() === 0) continue;
    transformPrimitive(primitive, place.matrix);
    if (!groups.has(slice.group)) groups.set(slice.group, []);
    groups.get(slice.group).push(primitive);
  }
  if (config.screenQuad) groups.set('screen', [screenQuad(doc, config.screenQuad)]);
  const car = doc.createNode('car');
  scene.addChild(car);
  const add = (name, parent, primitives, origin = [0, 0, 0]) => {
    const node = doc.createNode(name).setTranslation(origin);
    parent.addChild(node);
    if (primitives?.length) {
      const back = origin.map((v) => -v);
      for (const p of primitives) transformPrimitive(p, translation(back));
      node.setMesh(meshFor(doc, name, primitives));
    }
    return node;
  };
  const facts = {};
  for (const name of ['body', 'overhead', 'screen', 'mirrors', 'lamps_head', 'lamps_brake']) {
    const primitives = groups.get(name);
    if (name === 'screen' && primitives && config.screenUv === 'planar') planarUv(doc, primitives);
    if (primitives || name === 'body' || name === 'overhead') add(name, car, primitives);
  }
  const steering = groups.get('steering');
  if (steering) {
    const box = boundsOf(steering);
    const pivot = box.min.map((v, a) => (v + box.max[a]) / 2);
    // The shape of a wheel with paddles and a column does not give its axis reliably.
    const rake = ((config.steeringRake ?? 15) * Math.PI) / 180;
    let axis = config.steeringAxis ?? [0, Math.sin(rake), Math.cos(rake)];
    if (axis[2] < 0) axis = axis.map((v) => -v);
    add('steering', car, steering, pivot).setExtras({ axis: normalise(axis).map((v) => +v.toFixed(4)) });
    facts.steering = { pivot, axis };
  }
  if (config.overheadCover) {
    car.addChild(doc.createNode('overhead_cover').setTranslation(config.overheadCover.centre)
      .setMesh(doc.createMesh('overhead_cover').addPrimitive(coverDisc(doc, config.overheadCover.radius))));
  }
  for (const key of WHEELS) {
    const hub = place.hubs[key];
    const node = add(`hub_${key}`, car, groups.get(`hub_${key}`), hub.centre).setExtras({ radius: +hub.radius.toFixed(4) });
    const spin = groups.get(`spin_${key}`);
    if (!spin) throw new Error(`Nothing was put in spin_${key}`);
    add(`spin_${key}`, node, spin, hub.centre).setTranslation([0, 0, 0])
      .setExtras({ axle: hub.axle.map((v) => +v.toFixed(5)) });
  }
  facts.groups = [...groups.keys()].sort();
  return facts;
}
