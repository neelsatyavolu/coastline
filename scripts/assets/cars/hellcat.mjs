// "DODGE CHARGER SRT (POLICE)" by temich on Sketchfab, CC BY-NC 4.0.
// +Z forward, +X to the driver's left. The source is scaled 0.01 at its root.
import { HELLCAT } from '../../../src/car/catalog/hellcat.ts';

const BLACK_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC', 'base64',
);

/** World-space corners of every vertex drawn with `material`, in the source frame. */
function pointsOf(doc, material) {
  const points = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const part of mesh.listPrimitives()) {
      if (part.getMaterial()?.getName() !== material) continue;
      const position = part.getAttribute('POSITION');
      const p = [0, 0, 0];
      for (let i = 0; i < position.getCount(); i++) {
        const [x, y, z] = position.getElement(i, p);
        points.push([
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ]);
      }
    }
  }
  if (!points.length) throw new Error(`hellcat: no "${material}" geometry`);
  return points;
}

/**
 * The live dash canvas: the cluster draws in the canvas's upper 384 rows (v 0.625 to 1),
 * the terminal below it (v 0 to 0.625). Both quads face the driver, who looks along +Z,
 * so the canvas's left edge sits at the larger X.
 */
function displays(doc) {
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const map = doc.createTexture('display').setMimeType('image/png').setImage(BLACK_PIXEL);
  const material = doc.createMaterial('Display').setBaseColorTexture(map).setMetallicFactor(0).setRoughnessFactor(0.3);
  const mesh = doc.createMesh('Displays');
  // `xl` and `xr`: the driver's left and right edges; `bottom` and `top`: [height, depth] of each edge.
  const quad = (xl, xr, [yb, zb], [yt, zt], v0, v1) => {
    const position = new Float32Array([xl, yb, zb, xr, yb, zb, xr, yt, zt, xl, yt, zt]);
    // Faces the driver (-Z), tilted with the screen's rake.
    const length = Math.hypot(zt - zb, yt - yb);
    const normal = [0, (zt - zb) / length, -(yt - yb) / length];
    const normals = new Float32Array(12);
    for (let i = 0; i < 4; i++) normals.set(normal, i * 3);
    const uv = new Float32Array([0, v0, 1, v0, 1, v1, 0, v1]);
    const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    mesh.addPrimitive(doc.createPrimitive().setMaterial(material)
      .setAttribute('POSITION', accessor('VEC3', position))
      .setAttribute('NORMAL', accessor('VEC3', normals))
      .setAttribute('TEXCOORD_0', accessor('VEC2', uv))
      .setIndices(accessor('SCALAR', new Uint16Array([0, 1, 2, 0, 2, 3]))));
  };

  // Instrument cluster: the gauge faces, just ahead of the needles they replace.
  const gauges = pointsOf(doc, 'dod_chargersrthellcat_15_gauges_lite');
  const gx = gauges.map((p) => p[0]), gy = gauges.map((p) => p[1]), gz = gauges.map((p) => p[2]);
  const face = Math.min(...gz) - 0.0015;
  const midY = (Math.min(...gy) + Math.max(...gy)) / 2;
  const width = Math.max(...gx) - Math.min(...gx) + 0.012;
  const height = width * 384 / 1024;
  const midX = (Math.min(...gx) + Math.max(...gx)) / 2;
  quad(midX + width / 2, midX - width / 2, [midY - height / 2, face], [midY + height / 2, face], 0.625, 1);

  // Uconnect screen: keep its own rake, lifted a hair towards the driver.
  const nav = pointsOf(doc, 'Navigation');
  const ny = nav.map((p) => p[1]);
  const mid = (Math.min(...ny) + Math.max(...ny)) / 2;
  const depth = (rows) => rows.reduce((sum, p) => sum + p[2], 0) / rows.length - 0.0015;
  const lower = nav.filter((p) => p[1] < mid), upper = nav.filter((p) => p[1] >= mid);
  const nx = nav.map((p) => p[0]);
  quad(Math.max(...nx), Math.min(...nx), [Math.min(...ny), depth(lower)], [Math.max(...ny), depth(upper)], 0, 0.625);

  root.getDefaultScene().addChild(doc.createNode('Displays').setMesh(mesh));
}

// Frame M: source units times the build scale (1.751), about the build centre.
const ROOF = { min: [-0.7, 1.62, -0.5], max: [0.7, 1.8, 0.15] };
// Opaque, untextured materials that look alike, drawn as one.
const BLACK = /^(frame|INT_Plastic|INTEXT_Plastic|EXT_Rubber|EXT_Plastic_env|INT_plastic_leather_blk|INT_Plastic_Env|INT_Plastic_NM|INT_Rubber|CAR_PAINT2|MET_1|licenseframeg2|EXT_Plastic\.001|EXT_Plastic_Env|INT_Plastic\.001|black_solid|INT_Plastic_ridges_008b_nrml(\.001)?)$/;
const CHROME = /^(CHROME|EXT_Chrome_hellcat|EXT_Chrome_exh|EXT_Chrome\.001|Material\.001|Wheel_Chrome)$/;
// Satin cabin brightwork: bezels, paddles, handles.
const SATIN = /^(INTEXT_Chrome|INT_Chrome_matte|INT_Chrome\.001)$/;

export default {
  forward: '+z',
  up: '+y',
  async prepare(doc) {
    const { title, author, licence, url } = HELLCAT.look.credit;
    doc.getRoot().getAsset().extras ??= { title, author, license: licence, source: url };
    displays(doc);
  },
  tyres: { material: /^dueleratnik/ },
  axles: { material: /^Wheel_dinghyblack$/ },
  wheelSplit: 'quadrant',
  groups: [
    // The live canvas replaces the printed dials, their needles and the nav slide.
    { group: 'screen', material: /^Display$/ },
    { group: 'hidden', node: /ARROW_(RPM|SPEED)|NAV_SCREEN/ },
    { group: 'hidden', material: /gauges_(lite|diff)|tach_graphics|^INT_grill2$|^tech-slide|^Navigation$/ },
    // Fully transparent shells and specks too small to see from the seat.
    { group: 'hidden', material: /^(black|black_30_percent_alpha|Glass_int|Glass_int\.001|key_hole_002_(ext|int)|srt_00[18]|en_ridges_002b_nrml|EXT_Redeye|Material\.004|INT_speaker_diff|INT_alcnt|dod_chargersrthellcat_15_(doortags_diff_int_alpha|doortags_diff_alpha|symbols_diff_int_alpha_nolit|symbols_embossed_opac_int))$/ },
    { group: 'spin', node: /RootNode\/(RIM_|WHEEL_|wheel_lf_|DISK_)/ },
    { group: 'hub', node: /RootNode\/CALIPER_/ },
    { group: 'steering', node: /STEER_HR/ },
    { group: 'mirrors', material: /^Mirror$/ },
    // Light bar lens on the roof, visor bar behind the screen and the rear deck bar.
    { group: 'body', material: /^(Glass|Glass\.001|CAR_PAINT2)$/, box: ROOF, where: (t) => t.c[0] > 0, rename: 'bar_red' },
    { group: 'body', material: /^(Glass|Glass\.001|CAR_PAINT2)$/, box: ROOF, rename: 'bar_blue' },
    { group: 'body', material: /^INT_Red$/, where: (t) => t.c[0] > 0, rename: 'bar_red' },
    { group: 'body', material: /^INT_Red$/, rename: 'bar_blue' },
    { group: 'body', material: /^tailred\.003$/, where: (t) => t.c[0] > 0, rename: 'bar_red' },
    { group: 'body', material: /^tailred\.003$/, rename: 'bar_blue' },
    { group: 'lamps_brake', material: /^light1$/ },
  ],
  merge: [
    { from: BLACK, to: 'EXT_Plastic' },
    { from: CHROME, to: 'EXT_Chrome' },
    { from: SATIN, to: 'INT_Chrome' },
    { from: /^INT_fabric_roof_nr$/, to: 'INT_carpet_black_dif' },
    { from: /^(Glass|Glass\.001|INTERNAL_glass|EXT_grillepl1)$/, to: 'EXT_Glass' },
    { from: /^Brake_Disc\.002$/, to: 'Wheel_dinghyblack' },
    { from: /^stitch_003_glos_int_third_paint$/, to: 'INT_moket2_third_paint' },
    { from: /^(EXT_Red|INT_red1)$/, to: 'tailred' },
    { from: /^INT_Leather$/, to: 'INT_leather_perforated_third_paint' },
  ],
  textures: { size: 1024, quality: 88, sizes: [{ match: /^(light1|light|Headlight_Reflector|INT_carbon_fiber)$/, size: 512 }] },
  screenUv: 'source',
  steeringRake: 22,
};
