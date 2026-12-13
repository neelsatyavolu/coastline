// Revuelto 3.0 (SDC PERFORMANCE). Extra-wide arches and splitters. The stock
// wheelbase sets the scale. Centre the tyres under the offset body kit.
import { BoxGeometry, CylinderGeometry, TorusGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const scale = 0.85871;
const centre = [-0.83048, 0.0176];

// The model has tinted windows and an empty shell. Add a binnacle and wheel
// in game coordinates, undoing placement before the usual asset build.
function cockpit(doc) {
  const root = doc.getRoot();
  const mesh = doc.createMesh('Cockpit');
  root.getDefaultScene().addChild(doc.createNode('Cockpit').setMesh(mesh));
  const dark = doc.createMaterial('Cockpit').setBaseColorFactor([0.005, 0.006, 0.007, 1]);
  const metal = doc.createMaterial('Spokes').setBaseColorFactor([0.042, 0.048, 0.053, 1]);
  const black = doc.createMaterial('Piano').setBaseColorFactor([0.001, 0.001, 0.002, 1]).setRoughnessFactor(0.36);
  const orange = doc.createMaterial('Stitch').setBaseColorFactor([0.32, 0.045, 0.003, 1]);
  const accessor = (type, array) => doc.createAccessor().setBuffer(root.listBuffers()[0]).setType(type).setArray(array);
  function add(g, material = dark) {
    g.translate(0, -0.614, 0.27).rotateY(Math.PI / 2).scale(1 / scale, 1 / scale, 1 / scale)
      .translate(centre[0], 0, centre[1]);
    mesh.addPrimitive(doc.createPrimitive().setMaterial(material)
      .setAttribute('POSITION', accessor('VEC3', g.attributes.position.array))
      .setAttribute('NORMAL', accessor('VEC3', g.attributes.normal.array))
      .setIndices(accessor('SCALAR', g.index?.array ?? Uint16Array.from({ length: g.attributes.position.count }, (_, i) => i))));
  }
  const pad = (w, h, d, r = 0.01) => new RoundedBoxGeometry(w, h, d, 2, r);
  // Header and sloped dash meet the roof and the lower edge of the glass.
  add(pad(1.19, 0.037, 0.36).translate(0, 1.052, -0.503));
  add(pad(1.56, 0.345, 0.61, 0.07).rotateX(-0.19).translate(0, 0.495, -1.225));
  add(pad(1.52, 0.095, 0.45, 0.035).rotateX(0.06).translate(0, 0.633, -1.19));
  add(pad(0.406, 0.157, 0.318, 0.064).rotateX(0.19).translate(-0.35, 0.735, -1.218));
  const cluster = (g, m) => add(g.rotateX(-0.21).translate(-0.35, 0.76, -1.05), m);
  cluster(pad(0.367, 0.162, 0.108, 0.021).translate(0, 0, -0.059));
  cluster(pad(0.337, 0.137, 0.019).translate(0, 0, -0.011), black);
  cluster(pad(0.374, 0.014, 0.173).translate(0, 0.08, -0.024));
  for (const x of [-0.651, -0.08, 0.08, 0.651]) {
    const vent = (g, m) => add(g.rotateX(-0.19).translate(x, 0.607, -0.943), m);
    vent(pad(0.154, 0.091, 0.066, 0.024), metal);
    vent(pad(0.145, 0.082, 0.029, 0.014).translate(0, 0, 0.021), black);
    for (let n = -2; n <= 2; n++) vent(new BoxGeometry(0.122, 0.003, 0.01).translate(0, n * 0.013, 0.036));
    vent(pad(0.024, 0.009, 0.009).translate(0, 0, 0.042), metal);
  }
  for (const side of [-1, 1]) {
    add(pad(0.36, 0.125, 0.13, 0.021).rotateZ(-side * 0.26).translate(side * 0.143, 0.435, -0.881));
    add(pad(0.31, 0.002, 0.01).rotateZ(-side * 0.26).translate(side * 0.15, 0.486, -0.812), orange);
    add(pad(0.034, 0.226, 0.019).rotateZ(-side * 0.20).translate(-0.35 + side * 0.127, 0.573, -0.809), metal);
  }
  for (const side of [-1, 1]) {
    add(new BoxGeometry(0.41, 0.58, 0.15).rotateX(-0.22).translate(side * 0.35, 0.56, 0.12));
    add(new BoxGeometry(0.235, 0.19, 0.13).rotateX(-0.22).translate(side * 0.35, 0.91, 0.18));
  }
  const wheel = (g, m) => add(g.rotateX(-0.21).translate(-0.35, 0.555, -0.717), m);
  wheel(new TorusGeometry(0.165, 0.019, 16, 84));
  wheel(new TorusGeometry(0.165, 0.0196, 16, 4, 0.086).rotateZ(Math.PI / 2 - 0.043), orange);
  wheel(new TorusGeometry(0.15, 0.0014, 6, 84).translate(0, 0, 0.012), orange);
  wheel(new CylinderGeometry(0.068, 0.072, 0.06, 6).rotateX(Math.PI / 2));
  wheel(new CylinderGeometry(0.059, 0.062, 0.012, 6).rotateX(Math.PI / 2).translate(0, 0, 0.033), black);
  wheel(pad(0.32, 0.031, 0.021), metal);
  for (const side of [-1, 1]) {
    wheel(new BoxGeometry(0.021, 0.13, 0.021).rotateZ(side * 0.39).translate(side * 0.04, -0.099, 0), metal);
    wheel(pad(0.063, 0.073, 0.041).translate(side * 0.109, 0, 0.005), black);
    wheel(new CylinderGeometry(0.016, 0.018, 0.012, 20).rotateX(Math.PI / 2).translate(side * 0.109, 0.012, 0.031), metal);
    wheel(pad(0.025, 0.008, 0.012).translate(side * 0.109, -0.019, 0.027), orange);
  }
}

export default {
  forward: '-x',
  up: '+y',
  scale,
  centre,
  prepare(doc) {
    cockpit(doc);
    for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
      if (!p.getMaterial().getBaseColorTexture()) p.setAttribute('TEXCOORD_0', null);
    }
  },
  tyres: { material: /^pneu/ },
  wheelSplit: 'quadrant',
  groups: [
    // The near-invisible lens overlays and tiny lettering on the engine
    // account for over 90k triangles even after simplification.
    { group: 'hidden', material: /^Material\.08[236]$/ },
    // The centre sensor cover hangs across the windshield from inside.
    { group: 'overhead', material: /^Material\.071$/, box: { min: [-0.92, 0.32, -0.6], max: [-0.38, 0.5, 0.6] } },
    { group: 'steering', material: /^(Cockpit|Spokes|Piano|Stitch)$/, where: (t) => t.c[1] < 0.2 && t.c[0] > -0.51 && t.c[0] < -0.3 },
    { group: 'lamps_head', material: /^Material\.003$/ },
    { group: 'lamps_brake', material: /^Material\.(045|085)$/ },
    { group: 'hub', material: /^Material\.01[234]$/ },
    { group: 'spin', material: /^(pneu|visse|plaquette|PZEO|Rim_Texture|BLEU_DETAILS|BLACK|CRBN_JANTE|Material\.065)/ },
    { group: 'spin', material: /^CRBN_CRBN$/, wheel: { reach: 0.33, side: 0.23, island: true } },
  ],
  merge: [
    { from: /^(Material\.065|BLEU_DETAILS|visse|BLACK|CRBN_JANTE)/, to: 'Rim_Texture' },
    { from: /^Material\.01[23]$/, to: 'Material.014' },
  ],
  simplify: [
    { material: /^(Cockpit|Spokes|Piano|Stitch)$/, ratio: 1 },
    { material: /^Material\.(072|073|087)$/, ratio: 0.32, error: 0.002 },
    { material: /^Material\.(003|045)$/, ratio: 0.6, error: 0.001 },
    { material: /^(Rim_Texture|CRBN_CRBN)/, ratio: 0.28, error: 0.003 },
    { ratio: 0.1, error: 0.01 },
  ],
  textures: { size: 1024, quality: 88 },
  screenQuad: { centre: [-0.35, 0.76, -1.05], width: 0.316, height: 0.119, tilt: 12 },
  screenUv: 'planar',
  steeringRake: 12,
};
