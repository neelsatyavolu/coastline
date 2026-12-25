// American Highway Patrol Car.glb, supplied with the project as patrol.glb.
// +Z forward. Each wheel mesh covers both sides of one axle.
import { patrolCabin } from './patrolCabin.mjs';
import { PATROL } from '../../../src/car/catalog/patrol.ts';

export default {
  forward: '+z',
  up: '+y',
  async prepare(doc) {
    // This Blender export carries no attribution in the GLB.
    const { title, author, licence, url } = PATROL.look.credit;
    doc.getRoot().getAsset().extras ??= { title, author, license: licence, source: url };
    await patrolCabin(doc);
    // Drop unused UV seams so the tread and plastic trim simplify cleanly.
    for (const mesh of doc.getRoot().listMeshes()) for (const part of mesh.listPrimitives()) {
      if (!part.getMaterial().getBaseColorTexture()) part.setAttribute('TEXCOORD_0', null);
    }
  },
  tyres: { material: /^Tires$/ },
  axles: { material: /^Rims$/ },
  wheelSplit: 'quadrant',
  groups: [
    { group: 'hidden', node: /Calliper|Brake Disc/, material: /Screw|Brass|screw/ },
    { group: 'hidden', node: /Brake Disc/, material: /^black plastic$/ },
    { group: 'spin', node: /Wheels|Brake Disc/ },
    { group: 'hub', node: /Calliper/ },
    { group: 'overhead', node: /Visor Lights/ },
    // Cockpit mode already has a live rear camera in the windshield.
    { group: 'overhead', material: /^(Console|CabinMirror)$/, islandIn: { min: [-0.15, 1.23, 0.19], max: [0.15, 1.38, 0.36] } },
    { group: 'screen', material: /^Display$/ },
    { group: 'steering', material: /^Wheel/ },
    { group: 'hidden', material: /^Interior$/, islandIn: { min: [0.2, 0.65, 0.32], max: [0.7, 1.1, 0.58] } },
    { group: 'mirrors', material: /Mirror$/ },
    { group: 'lamps_head', material: /^Headlight emission$/ },
    { group: 'lamps_brake', material: /^taillights$/ },
    { group: 'body', material: /^Police Lights Glass/, where: (t) => t.c[0] > 0, rename: 'bar_red' },
    { group: 'body', material: /^Police Lights Glass/, rename: 'bar_blue' },
  ],
  merge: [
    // Reuse dark metals on the running gear to make room for the cockpit draws.
    { from: /^(Caliper|Caliper black|Exhaust|Hub)$/, to: 'Rims' },
    { from: /^(Screw 2|Screw dark|Silver Metallic|Headlight chrome|Intercooler|Taillights [34])/, to: 'Rims C2' },
  ],
  simplify: [
    { material: /^Tires$/, ratio: 0.035, error: 0.018 },
    { node: /Calliper|Brake Disc/, ratio: 0.05, error: 0.025 },
    { material: /^State Trooper/, ratio: 0.32, error: 0.001 },
    { material: /^(black plastic|Black Rubber|Plastic|Taillights 3|Intercooler|Taillight Glass)/, ratio: 0.18, error: 0.003 },
  ],
  materials: [
    { match: /^Tires$/, edit: (m) => m.setBaseColorFactor([0.015, 0.015, 0.018, 1]) },
    { match: /^bar_/, edit: (m) => m.setAlphaMode('OPAQUE').setAlpha(1).setRoughnessFactor(0.15) },
  ],
  textures: { size: 4096, quality: 95 },
  screenUv: 'source',
  steeringRake: 13.75,
};
