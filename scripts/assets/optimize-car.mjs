// Builds one drivable car from its downloaded model.
//
//   node scripts/assets/optimize-car.mjs <id>
//
// Reads assets-raw/cars/<source> as set in scripts/assets/cars/<id>.mjs and writes
// public/assets/models/cars/<id>.glb in the layout of src/car/modelContract.ts.
// Source models are data: nothing in them is run.
//
// A car config (default export of scripts/assets/cars/<id>.mjs):
//
//   source       file in assets-raw/cars (default `<id>.glb`)
//   forward, up  source axes, e.g. '+z' and '+y'
//   yaw, roll    degrees about +y, then about +z, applied first, for a source that
//                sits askew or leans
//   flipNormals  turns round normals that point into the source's surfaces
//   length       real length in metres (default 2 * spec.halfLength); or `scale`
//   centre       [a, b]: source point on the two horizontal axes that becomes the
//                middle (default: middle of the bounds). Frame M below.
//   axleMid      game z of the axle midpoint (default (toRear - toFront) / 2 from the spec)
//   tyres        rule picking the tyres; the hubs, radii and axles come from them
//   axles        rule picking the parts whose shape gives the axles (default the
//                tyres), for a tyre mesh whose vertices are not even all round
//   wheelSplit   'named' (by `corners`, else by each part's centre), 'quadrant'
//                (by each triangle's centre) or 'cylinder' (by the nearest hub,
//                only inside its tyre)
//   corners      { FL: /node/, FR, RL, RR } for 'named'
//   groups       rules, first match wins; unmatched triangles go to `body`
//   merge        [{ from: /material/, to: 'material name' }]: draw one material with
//                another that looks the same, to save draws; rules still see `from`
//   simplify     [{ material?, node?, group?, ratio, error?, lockBorder? }]
//   materials    [{ match: /material name/, edit(material) }], at build time
//   creaseNormals [{ material?, node?, degrees }]: rebuilds normals from the triangles,
//                keeping edges sharper than `degrees`
//   textures     { size: 1024, sizes: [{ match: /material/, size }], quality: 88 }
//   screenQuad   { centre, width, height, tilt }: adds a display (game axes, tilt in
//                degrees leaning back), to a model that has none or beside its own
//   screenUv     'planar' maps the dash canvas flat across `screen`; 'planar-each' maps it
//                onto each connected piece (a cluster and a centre display); 'source' keeps UVs
//   screenCrops  with 'planar-each': [{ box: { min, max } (game axes), u: [a, b], v: [a, b] }],
//                the part of the dash canvas shown on a display whose middle is in the box
//   occlusion    { materials, clear?, distance?, voxel?, floor? }: shades gaps and corners
//                into the vertex colours of matching materials; `clear` ones cast nothing
//   steeringRake degrees the steering column rises towards the driver (default 15);
//                or steeringAxis, a game-frame axis pointing at the driver
//   overheadCover { centre: [x, y, z], radius }: disc shown when `overhead` is hidden
//   budget       triangle limit (default the contract limit)
//   keepColours  keep COLOR_n vertex attributes (dropped by default)
//   prepare(doc) edits the source document before its parts are read, e.g. to
//                pose doors that the source leaves open
//
// A rule: { group, material?, node?, box?, islandIn?, wheel?, where?, rename? }
//   group      body spin hub steering screen mirrors lamps_head lamps_brake overhead hidden
//              (spin and hub get the corner added by `wheelSplit`)
//   material   regex on the material name; node: regex on the node path ('a/b/c')
//   box        { min, max } the triangle centre must lie in, frame M
//   islandIn   { min, max } the triangle's connected piece must lie inside, frame M
//   wheel      { reach, side?, island? }: within `reach` of the nearest axle and
//              `side` (0.3) along it; `island` measures from the piece's centre
//   rename     draw these triangles with a copy of their material under this name,
//              so `materials` edits and the look's roles can treat them apart
//   where(t)   any test: t.c (frame M), t.g (game axes, not yet placed), t.island
//              ({ min, max, centre, triangles } in M), t.hub / t.islandHub
//              ({ corner, radius, radial, along, distance }), t.material, t.path
//
// Frame M is the one in car-models.md: metres, the source's axes, M = scale *
// (world - centre) with y untouched, so its boxes can be pasted in.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { LIMITS, readGlbJson, summariseGlb } from '../../src/car/modelContract.ts';
import { assemble, placement } from './car/assemble.mjs';
import { compress, copyCredit, editMaterials, shrinkTextures } from './car/finish.mjs';
import { classify, findHubs, GROUPS } from './car/select.mjs';
import { orientation, readParts, toFrameM } from './car/source.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const id = process.argv[2];
if (!id || !/^[a-z0-9_]+$/.test(id)) {
  console.error('Usage: node scripts/assets/optimize-car.mjs <id>   (a file in scripts/assets/cars/)');
  process.exit(1);
}

const config = (await import(pathToFileURL(path.join(ROOT, 'scripts/assets/cars', `${id}.mjs`)).href)).default;
for (const rule of config.groups ?? []) {
  if (!GROUPS.has(rule.group)) throw new Error(`Unknown group "${rule.group}"`);
}
/** The catalog entry, when the car is drivable (police cars are not in it). */
async function specOf() {
  try {
    const module = await import(pathToFileURL(path.join(ROOT, 'src/car/catalog', `${id}.ts`)).href);
    return Object.values(module).find((v) => v?.spec?.id === id)?.spec ?? null;
  } catch {
    return null;
  }
}
const spec = await specOf();
const length = config.length ?? (spec ? spec.halfLength * 2 : undefined);
const axleMid = config.axleMid ?? (spec ? (spec.toRear - spec.toFront) / 2 : 0);

const source = path.join(ROOT, 'assets-raw/cars', config.source ?? `${id}.glb`);
const target = path.join(ROOT, 'public/assets/models/cars', `${id}.glb`);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(source);
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];
await config.prepare?.(doc);

const { parts, skipped } = readParts(doc, config);
for (const { from, to } of config.merge ?? []) {
  const target = root.listMaterials().find((m) => m.getName() === to);
  if (!target) throw new Error(`merge: the source has no material "${to}"`);
  // Only parts with the same vertex attributes join into one draw.
  const keep = parts.find((p) => p.material === to)?.primitive.listSemantics();
  // An untextured material needs no UVs, which would only keep its parts in separate draws.
  const plain = !target.getBaseColorTexture() && !target.getNormalTexture() && !target.getMetallicRoughnessTexture();
  if (plain) for (const p of parts.filter((p) => p.material === to || from.test(p.material))) {
    for (const semantic of p.primitive.listSemantics()) if (semantic.startsWith('TEXCOORD')) p.primitive.setAttribute(semantic, null);
  }
  for (const { primitive } of parts.filter((p) => from.test(p.material))) {
    primitive.setMaterial(target);
    for (const semantic of primitive.listSemantics()) if (keep && !keep.includes(semantic)) primitive.setAttribute(semantic, null);
  }
}
const frame = toFrameM(parts, { ...config, length });
const rotation = orientation(config.forward, config.up);
const hubs = findHubs(parts, config.tyres, rotation);
if (config.axles) {
  for (const [key, hub] of Object.entries(findHubs(parts, config.axles, rotation))) hubs[key].axle = hub.axle;
}
const slices = classify(parts, { ...config, groups: config.groups ?? [] }, hubs, rotation);
const place = placement(hubs, rotation, axleMid);

for (const node of root.listNodes()) node.dispose();
for (const mesh of root.listMeshes()) mesh.dispose();
const facts = assemble(doc, scene, slices, place, config);
for (const part of parts) part.primitive.dispose();

editMaterials(doc, config.materials);
await shrinkTextures(doc, config.textures);
copyCredit(doc, readGlbJson(new Uint8Array(readFileSync(source))).asset);
await compress(doc);
await io.write(target, doc);

const summary = summariseGlb(new Uint8Array(readFileSync(target)));
const bytes = statSync(target).size;
const budget = Math.min(config.budget ?? LIMITS.triangles, LIMITS.triangles);
const round = (v) => (typeof v === 'number' ? +v.toFixed(3) : v);
console.log(`${id}: ${(bytes / 1e6).toFixed(2)} MB, ${summary.triangles} triangles, ${summary.draws} draws`);
console.log('scale', round(frame.scale), 'centre', frame.origin.map(round), 'floor', round(place.floor), 'shift', place.shift.map(round));
console.log('groups', facts.groups.join(' '));
for (const [key, hub] of Object.entries(place.hubs)) {
  const camber = (Math.asin(Math.min(1, Math.abs(hub.axle[1]))) * 180) / Math.PI;
  console.log(`hub ${key}`, hub.centre.map(round), 'r', round(hub.radius), 'axle tilt', `${camber.toFixed(2)} deg`);
}
if (facts.steering) console.log('steering pivot', facts.steering.pivot.map(round), 'axis', facts.steering.axis.map(round));
if (skipped) console.log(`skipped ${skipped} non-triangle primitives`);
const problems = [
  bytes > LIMITS.bytes && `file is ${bytes} bytes, limit ${LIMITS.bytes}`,
  summary.triangles > budget && `${summary.triangles} triangles, budget ${budget}`,
  summary.draws > LIMITS.draws && `${summary.draws} draws, limit ${LIMITS.draws}`,
].filter(Boolean);
if (problems.length) {
  console.error(`Over the limits: ${problems.join('; ')}`);
  process.exit(2);
}
