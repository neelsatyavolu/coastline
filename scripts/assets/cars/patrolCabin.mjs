// Detail the original sedan shell in millimetres, in the car's mounted-camera frame.
import { BoxGeometry, CatmullRomCurve3, CylinderGeometry, PlaneGeometry, TorusGeometry, TubeGeometry, Vector3 } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import sharp from 'sharp';
import { mould, inscriptions, label } from './patrolTrim.mjs';
import { patrolWheel } from './patrolWheel.mjs';

const pad = (w, h, d, r = 4, n = 1) => new RoundedBoxGeometry(w, h, d, n, r);
const cylinder = (r, d) => new CylinderGeometry(r, r, d, 24).rotateX(Math.PI / 2);
const ring = (r, thickness) => new TorusGeometry(r, thickness, 6, 56);
const tube = (points, radius, steps = 24) =>
  new TubeGeometry(new CatmullRomCurve3(points.map((p) => new Vector3(...p))), steps, radius, 6);

export async function patrolCabin(doc) {
  const root = doc.getRoot();
  const mesh = doc.createMesh('Equipment');
  root.getDefaultScene().addChild(doc.createNode('Equipment').setMesh(mesh));
  const materials = new Map();
  const atlas = await inscriptions(doc);
  // A repeatable fine grain on the grained vinyl and leather, with no large source texture.
  let seed = 827;
  const noise = Buffer.alloc(256 * 256);
  for (let i = 0; i < noise.length; i++) {
    seed = seed * 16807 % 2147483647;
    noise[i] = 180 + seed % 67;
  }
  const grain = doc.createTexture('grain').setMimeType('image/png').setImage(
    await sharp(noise, { raw: { width: 256, height: 256, channels: 1 } }).png().toBuffer(),
  );
  const accessor = (type, array) => doc.createAccessor().setBuffer(root.listBuffers()[0]).setType(type).setArray(array);
  function add(g, name = 'DashPad') {
    const print = name.endsWith('Legend');
    const grained = name === 'DashPad' || name === 'WheelLeather';
    const pos = g.attributes.position;
    const uv = grained ? new Float32Array(pos.count * 2) : null;
    if (uv) for (let i = 0; i < pos.count; i++) {
      uv[i * 2] = (pos.getX(i) + 0.45 * pos.getZ(i)) / 149;
      uv[i * 2 + 1] = (pos.getY(i) - 0.67 * pos.getZ(i)) / 149;
    }
    // Undo the source's +Z forward, axle alignment and tyre floor (optimize-car build log).
    const scale = 1 / 1541.080345;
    g.translate(0, -20.56, -116.739).rotateY(Math.PI).scale(scale, scale, scale).translate(0, 0, 0.179865);
    if (!materials.has(name)) {
      const material = doc.createMaterial(name).setExtras({ name }).setMetallicFactor(0).setRoughnessFactor(0.75);
      // Keep the screen UVs through pruning. The renderer replaces this map with the live canvas.
      if (print) material.setBaseColorTexture(atlas).setAlphaMode('MASK').setAlphaCutoff(0.32)
        .setEmissiveTexture(atlas).setEmissiveFactor([0.21, 0.23, 0.25]);
      if (grained) material.setBaseColorTexture(grain);
      if (name === 'WheelMark') material.setEmissiveFactor([0.23, 0.29, 0.31]);
      if (name === 'Display') material.setBaseColorTexture(root.listTextures()[0]);
      if (name === 'Indicator') material.setEmissiveFactor([1, 0.32, 0.02]);
      materials.set(name, material);
    }
    const index = g.index?.array ?? Uint16Array.from({ length: g.attributes.position.count }, (_, i) => i);
    const primitive = doc.createPrimitive().setMaterial(materials.get(name))
      .setAttribute('POSITION', accessor('VEC3', g.attributes.position.array))
      .setAttribute('NORMAL', accessor('VEC3', g.attributes.normal.array))
      .setIndices(accessor('SCALAR', index));
    if (uv) primitive.setAttribute('TEXCOORD_0', accessor('VEC2', uv));
    if (name === 'Display' || print) primitive.setAttribute('TEXCOORD_0', accessor('VEC2', g.attributes.uv.array));
    mesh.addPrimitive(primitive);
  }

  // Preserve the panel axes when facing the angled terminal towards the driver.
  function screen(width, height, bottom, top) {
    const panel = new PlaneGeometry(width, height);
    const uv = panel.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, bottom + uv.getY(i) * (top - bottom));
    return panel;
  }

  // The shell leaves an empty, flat plate recess between the bumper markings.
  add(pad(320, 165, 12, 6).translate(0, 579, 2695), 'Satin');
  add(pad(307, 153, 8).translate(0, 579, 2700), 'Console');
  add(label('HIGHWAY PATROL', 203, 36).translate(0, 631, 2706), 'Legend');
  add(label('ST  827', 267, 100).translate(0, 561, 2706), 'Legend');
  for (const x of [-118, 118]) add(cylinder(5, 4).translate(x, 638, 2705), 'Satin');
  // Liner above the glass, behind the visors.
  add(pad(1190, 27, 160, 12).translate(0, 1386, -107), 'Console');
  // Padded crash rail and stitched brow, continuing into the door cards.
  add(pad(1510, 201, 268, 62, 4).translate(0, 905, -532));
  // The recessed instrument surround sweeps from the left outlet to the centre stack.
  const sweep = [[-732, 986], [-661, 1019], [-430, 1042], [-116, 1017], [152, 998], [213, 971],
    [212, 861], [147, 811], [119, 665], [-117, 665], [-151, 810], [-251, 833], [-699, 846], [-733, 893]];
  add(mould(sweep, 158, 19).translate(0, 0, -361));
  add(mould(sweep, 38, 6).translate(0, 0, -355), 'Console');
  add(tube([[-710, 1022, -372], [-546, 1050, -369], [-361, 1052, -373],
    [-186, 1040, -369], [114, 1018, -371], [201, 997, -370]], 1.7, 56), 'Thread');
  add(pad(1505, 38, 100, 15).translate(0, 858, -410), 'Console');
  add(pad(501, 9, 18, 4).translate(468, 873, -356), 'Console');
  add(pad(73, 27, 16, 8).translate(310, 850, -352), 'Satin');
  for (const s of [-1, 1]) {
    add(pad(92, 164, 700, 32).translate(s * 790, 945, -92));
    add(pad(41, 191, 696, 16).translate(s * 765, 804, -93));
    add(pad(16, 78, 612, 7).rotateX(-0.11).translate(s * 743, 907, -75), 'Console');
    add(pad(16, 4, 610, 2).rotateX(-0.11).translate(s * 742, 943, -75), 'Satin');
    add(pad(12, 55, 194, 6).translate(s * 735, 909, -148));
    add(pad(12, 13, 129, 5).rotateX(-0.13).translate(s * 722, 903, -145), 'Satin');
    add(pad(100, 53, 510, 24, 2).translate(s * 719, 729, 6));
    for (let k = 0; k < 4; k++) add(pad(17, 8, 23).translate(s * (700 + k % 2 * 21), 757,
      -76 + 31 * Math.floor(k / 2)), 'Console');
    add(pad(108, 55, 42, 18).rotateX(-0.12).translate(s * 741, 784, -129), 'Console');
  }
  // Header microphone, sun visors and the interior mirror above the driver's sight line.
  for (const side of [-1, 1]) add(pad(398, 33, 167, 15, 2).rotateX(-0.09).translate(side * 370, 1358, -79));
  add(tube([[0, 1365, -187], [0, 1339, -190], [0, 1307, -139]], 13), 'Console');
  const rearView = (g, m) => add(g.rotateY(-0.27).translate(0, 1307, -139), m);
  rearView(pad(247, 66, 31, 14, 3), 'Console');
  rearView(pad(232, 54, 8, 4).translate(0, 0, 14), 'CabinMirror');
  rearView(pad(20, 9, 12).translate(0, -34, 4), 'Console');

  // Cowl, recessed twin dial bezels and a single instrument glass.
  const cluster = (g, m) => add(g.scale(0.87, 0.87, 1).rotateX(-0.24).translate(-450, 933, -339), m);
  const hood = [[-186, 45], [-148, 79], [0, 91], [148, 79], [186, 45], [182, -45], [144, -76], [0, -80], [-144, -76], [-182, -45]];
  cluster(mould(hood, 55, 10).translate(0, 0, 7));
  cluster(pad(371, 151, 48, 21, 3).translate(0, 0, -16), 'Satin');
  cluster(pad(363, 144, 35, 16, 3).translate(0, 0, -7), 'Console');
  cluster(screen(346, 130, 0.625, 1).translate(0, 0, 12), 'Display');
  cluster(tube([[-189, 18, 20], [-175, 65, 22], [-119, 81, 25], [0, 88, 28], [119, 81, 25],
    [175, 65, 22], [189, 18, 20]], 8, 48), 'Console');
  for (const x of [-111, 111]) {
    cluster(ring(61, 5).translate(x, 0, 15), 'Console');
    cluster(ring(60, 1.8).translate(x, 0, 20), 'Satin');
    cluster(ring(58, 1.3).translate(x, 0, 18), 'Console');
  }

  // The column and indicator stalks stay fixed as the wheel turns.
  add(cylinder(55, 126).rotateX(-0.24).translate(-450, 842, -292), 'Console');
  patrolWheel((g, m) => add(g.scale(1000, 1000, 1000).rotateX(-0.24).translate(-450, 898, -169), m));
  {
    add(tube([[-450, 876, -300], [-560, 895, -293], [-631, 909, -275]], 9), 'Console');
    for (const [x, w, r, m] of [[179, 53, 15, 'DashPad'], [192, 4, 16, 'Satin'], [205, 19, 16, 'Console']]) {
      add(cylinder(r, w).rotateY(Math.PI / 2).rotateZ(-0.18).translate(-450 - x, 914, -273), m);
    }
  }

  // Column selector, headlamp dial and recessed starter.
  add(tube([[-400, 868, -282], [-330, 903, -276], [-270, 937, -260], [-232, 950, -257]], 10), 'Console');
  const shift = (g, m) => add(g.rotateZ(0.19).translate(-215, 955, -256), m);
  shift(pad(85, 35, 42, 16, 3), 'Console');
  shift(pad(60, 16, 10).translate(2, 0, 18));
  shift(label('PRND', 42, 10).translate(2, 0, 24), 'Legend');
  shift(pad(5, 23, 32, 2).translate(42, 0, 0), 'Satin');
  add(pad(175, 112, 107, 22).translate(-650, 792, -375));
  add(cylinder(41, 18).translate(-684, 799, -320), 'Console');
  add(ring(40, 1.3).translate(-684, 799, -310), 'Satin');
  add(cylinder(24, 27).translate(-684, 799, -307));
  add(pad(46, 12, 15).rotateZ(-0.37).translate(-684, 799, -293), 'Console');
  add(label('AUTO', 17, 9).translate(-685, 831, -309), 'Legend');
  for (let i = 0; i < 3; i++) add(pad(12, 22, 9).translate(-627 + 15 * i, 799, -317), 'Console');
  add(cylinder(21, 17).translate(-208, 841, -344), 'Satin');
  add(cylinder(17, 7).translate(-208, 841, -337), 'Console');
  for (const [i, text] of ['START', 'STOP'].entries()) add(label(text, 23, 10).translate(-208, 846 - 10 * i, -333), 'Legend');

  // Shallow, flush vents built into the fascia. Each shutter has a metallic thumb tab.
  for (const x of [-687, -163, 163, 678]) {
    const vent = (g, m) => add(g.scale(Math.abs(x) < 200 ? 0.82 : 0.96, 1, 1)
      .rotateX(-0.08).translate(x, 937, -348), m);
    vent(pad(103, 123, 36, 17, 3).translate(0, 0, -11), 'Satin');
    vent(pad(97, 117, 34, 16, 3).translate(0, 0, -8), 'Console');
    for (const i of [-1, 0, 1]) vent(new BoxGeometry(2, 88, 4).translate(i * 25, 5, 11));
    for (let i = -2; i <= 3; i++) vent(pad(86 - (Math.abs(i) > 2 ? 6 : 0), 3, 14, 1)
      .rotateX(-0.22).translate(0, 14 * i, 15));
    vent(pad(34, 11, 14, 4).translate(0, 14, 22), 'Console');
    vent(pad(28, 3, 3, 1).translate(0, 15, 29), 'Satin');
    vent(pad(36, 7, 12, 3).translate(0, -46, 14));
    for (let i = -5; i <= 5; i++) vent(new BoxGeometry(1, 5, 1).translate(i * 3, -46, 20), 'Thread');
  }
  add(pad(239, 157, 32, 10).translate(0, 930, -344), 'Console');
  add(pad(208, 130, 9).translate(0, 930, -327), 'Satin');
  add(pad(202, 125, 6).translate(0, 930, -323), 'Console');
  add(label('FM    89.7    95.1    98.1    101.3    105.7', 186, 24).translate(0, 979, -319), 'Legend');
  add(label('98.1', 72, 40).translate(0, 946, -319), 'Legend');
  add(label('RADIO    MEDIA    CLIMATE    APPS', 184, 24).translate(0, 883, -319), 'Legend');
  add(new BoxGeometry(191, 1.2, 1).translate(0, 967, -319), 'Indicator');
  for (let x = -19; x <= 19; x++) add(new BoxGeometry(1, x % 5 ? 6 : 10, 1).translate(x * 4, 920, -319), x ? 'Thread' : 'Indicator');
  for (const side of [-1, 1]) {
    for (const slope of [-1, 1]) add(new BoxGeometry(10, 1.3, 1).rotateZ(slope * 0.65)
      .translate(side * 73, 946 - side * slope * 3, -319), 'Thread');
  }
  for (const x of [-87, 87]) {
    add(cylinder(21, 19).translate(x, 817, -339), 'Satin');
    add(cylinder(18, 24).translate(x, 817, -332), 'Console');
    add(new BoxGeometry(2, 6, 1).translate(x, 830, -319), 'Thread');
    add(label(x < 0 ? 'VOL' : 'AUX', 23, 12).translate(x, 817, -319), 'Legend');
  }
  for (let x = -48; x <= 48; x += 24) {
    add(pad(22, 20, 10, 3).translate(x, 817, -344));
    add(new BoxGeometry(11, 2, 1).translate(x, 821, -338), 'Indicator');
  }

  // Console mounting bracket, lower knee bolster and door speaker grille.
  add(pad(205, 239, 173, 17).translate(0, 707, -302), 'Console');
  add(pad(307, 95, 55, 15).translate(-455, 806, -350));
  for (let i = 0; i < 8; i++) add(new BoxGeometry(16, 3, 116).translate(-742, 773 + i * 7, -73), 'Console');
  for (let i = 0; i < 6; i++) {
    add(pad(24, 17, 16, 3).translate(-72 + i * 29, 697, -213));
    add(new BoxGeometry(13, 2, 1).translate(-72 + i * 29, 701, -204), i < 2 ? 'Indicator' : 'Thread');
  }

  // Rugged dispatch terminal, rubber bumpers, captive screws and illuminated keys.
  const terminal = (g, m) => add(g.scale(0.89, 0.89, 1).rotateX(-0.38).rotateY(-0.69).translate(2, 848, -181), m);
  terminal(pad(325, 226, 51, 12, 2), 'Console');
  terminal(pad(301, 195, 12, 6).translate(0, 6, 24));
  terminal(screen(280, 175, 0, 0.625).translate(0, 7, 31), 'Display');
  for (const s of [-1, 1]) {
    for (const top of [-1, 1]) {
      terminal(pad(27, 49, 60, 6).translate(s * 153, top * 91, 4));
      terminal(cylinder(3, 2).translate(s * 151, top * 92, 35), 'Satin');
    }
  }
  for (let i = 0; i < 6; i++) {
    terminal(pad(25, 10, 6, 2).translate(i * 34 - 85, -101, 26));
    terminal(label('F' + (i + 1), 10, 7).translate(i * 34 - 85, -101, 30), 'Legend');
  }
  for (let i = -10; i <= 10; i++) terminal(new BoxGeometry(2, 6, 1).translate(4 * i, 110, 26));
  terminal(pad(274, 15, 13, 6).translate(0, -118, 2));
  // Mounted keyboard below the dispatch screen and a shock-isolated cradle.
  terminal(pad(309, 20, 156, 8).translate(0, -127, 77), 'Console');
  for (let row = 0; row < 5; row++) for (let col = -7; col <= 7; col++) {
    terminal(new BoxGeometry(17, 5, 18).translate(col * 19, -115, 20 + row * 22));
  }
  terminal(pad(108, 5, 20, 2).translate(0, -115, 130));
  add(tube([[2, 656, -302], [2, 696, -185], [2, 767, -192]], 20), 'Console');
  terminal(cylinder(2, 2).translate(-116, -101, 26), 'Indicator');
  // Hand microphone, speaker grille, push-to-talk switch and coiled lead.
  const mic = (g, m) => add(g.rotateZ(-0.15).rotateY(-0.38).translate(-185, 843, -173), m);
  mic(pad(78, 105, 54, 18, 3), 'Console');
  mic(pad(68, 82, 23, 11, 2).translate(0, 8, 20));
  for (let i = 0; i < 7; i++) mic(pad(48, 4, 4, 2).translate(0, 31 - i * 7, 32), 'Console');
  mic(pad(11, 41, 26).translate(-38, 8, 0));
  mic(pad(24, 5, 2).translate(0, -21, 32), 'Thread');
  const cord = Array.from({ length: 151 }, (_, i) => {
    const t = i / 150, a = t * Math.PI * 30;
    return [-191 + 95 * t + 8 * Math.cos(a), 796 - 176 * t, -168 + 56 * t + 8 * Math.sin(a)];
  });
  add(tube(cord, 3, 240), 'Console');
}
