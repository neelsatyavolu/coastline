// Dimensions in mm, +Z towards the driver. The caller places the assembled wheel.
import { BoxGeometry, CylinderGeometry, TorusGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { label, mould, piping } from './patrolTrim.mjs';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function patrolWheel(add) {
  const leather = [], metal = [], rubber = [], ink = [], badge = [];
  const pad = (w, h, d, r, n = 2) => new RoundedBoxGeometry(w, h, d, n, r);
  const print = (g) => add(g.scale(0.001, 0.001, 0.001), 'WheelLegend');
  const turn = 2 * Math.PI;

  // The thumb rests swell into the opening just above the horizontal spokes.
  const rim = new TorusGeometry(165, 18, 20, 156);
  const position = rim.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const inward = (183 - Math.hypot(x, y)) / 36;
    const grip = Math.exp(-(((y - 47) / 28) ** 2));
    const swell = inward * grip * 11 / 165;
    position.setXYZ(i, x * (1 - swell), y * (1 - swell), z * (1.08 + grip * 0.14));
  }
  rim.computeVertexNormals();
  leather.push(rim);

  // Laced inner seam, interrupted at the spokes and the four leather joints.
  for (let i = 0; i < 144; i++) {
    const a = turn * i / 144;
    const x = Math.cos(a), y = Math.sin(a);
    if ((y > -0.23 && y < 0.57) || (y < 0 && Math.abs(x) < 0.28)) continue;
    metal.push(new BoxGeometry(0.85, 4.3, 0.85).rotateZ(i % 2 ? 0.43 : -0.43)
      .translate(151.8, 0, 13.15).rotateZ(a));
  }
  for (const a of [0.63, -0.53, Math.PI - 0.63, Math.PI + 0.53]) {
    rubber.push(new TorusGeometry(165, 18.28, 20, 1, 0.009).scale(1, 1, 1.08).rotateZ(a));
  }

  // The lower spoke wraps around a narrow opening, flaring out at the rim.
  rubber.push(new CylinderGeometry(56, 43, 38, 48).rotateX(Math.PI / 2).translate(0, -3, -31));
  for (const side of [-1, 1]) {
    const mirrored = (points) => points.map(([x, y]) => [x * side, y]);
    const stem = mirrored([[35, -58], [58, -55], [43, -118], [53, -152], [4, -156], [4, -140], [20, -132]]);
    leather.push(mould(stem, 26, 6).translate(0, 0, 8));
    metal.push(mould(mirrored([[33, -62], [51, -64], [35, -135], [19, -151], [1, -151], [1, -139], [16, -134]]), 9, 2).translate(0, 0, 11));

    // A single triangular switch pod sweeps from the airbag into each thumb rest.
    const pod = mirrored([[55, 38], [104, 36], [135, 20], [149, -1], [132, -25], [63, -38]]);
    leather.push(mould(pod, 38, 9).translate(0, 0, 12));
    rubber.push(mould(pod, 12, 3).translate(0, 0, 16));
    const key = (points) => leather.push(mould(mirrored(points), 5, 1).translate(0, 0, 19));
    key([[79, 33], [105, 31], [122, 24], [114, 15], [89, 16]]);
    key([[88, 12], [112, 12], [118, 4], [108, 0], [87, 1]]);
    key([[76, 31], [86, 15], [82, 0], [69, -1], [67, 24]]);
    key([[124, 21], [139, 5], [138, -2], [123, 1], [116, 13]]);
    key([[69, -5], [102, -4], [132, -6], [122, -15], [74, -18]]);
    for (let n = 0; n < 3; n++) {
      const x = side * (81 + n * 20);
      leather.push(pad(18, 13, 6, 2, 1).rotateZ(side * 0.13).translate(x, -26 + n * 2.5, 15));
      const y = -26 + n * 2.5;
      if (n === 1) ink.push(new TorusGeometry(2.4, 0.42, 4, 12).translate(x, y, 18.2));
      else for (const d of [-1, 1]) ink.push(new BoxGeometry(4, 0.8, 0.5).rotateZ(d * 0.4)
        .translate(x + d * 1.6, y, 18));
    }
  }
  for (const [x, y, angle] of [[-101, 23, 0], [-101, -11, Math.PI], [-129, 9, 1.57], [-75, 12, -1.57]]) {
    for (const s of [-1, 1]) ink.push(new BoxGeometry(4.5, 0.9, 0.6).rotateZ(-s * 0.7)
      .translate(s * 1.6, 0, 0).rotateZ(angle).translate(x, y, 19.2));
  }
  for (const [text, x, y, w] of [['OK', -101, 6, 11], ['SET +', 101, 23, 22], ['SET –', 101, -10, 22],
    ['CANC', 77, 11, 14], ['RES', 128, 9, 12]]) print(label(text, w, 10).translate(x, y, 19.4));
  ink.push(new TorusGeometry(4, 0.5, 4, 18, Math.PI * 1.35).rotateZ(-0.55).translate(101, 5, 19.3));
  ink.push(new BoxGeometry(4, 0.8, 0.6).rotateZ(0.9).translate(102, 7, 19.3));

  const cushion = [[-52, 52], [0, 57], [52, 52], [66, 25], [62, -31], [43, -65], [0, -72], [-43, -65], [-62, -31], [-66, 25]];
  leather.push(mould(cushion, 54, 14).translate(0, 0, 29));
  const recess = [[-42, 34], [0, 39], [42, 34], [49, 9], [38, -35], [22, -42], [0, -39], [-22, -42], [-38, -35], [-49, 9]];
  rubber.push(mould(recess, 7, 3).translate(0, 0, 31));
  metal.push(piping(recess, 1.7).translate(0, 0, 33));
  leather.push(mould(recess, 8, 3).scale(0.89, 0.88, 1).translate(0, 0, 33));
  rubber.push(pad(77, 14, 4, 2).translate(0, 11, 33));
  print(label('DODGE', 62, 10).translate(-7, 11, 35.3));
  print(label('SRS AIRBAG', 27, 7).translate(0, -55, 29.4));
  for (const x of [25, 31]) badge.push(new BoxGeometry(4.5, 11, 1).rotateZ(-0.49).translate(x, 11, 35.4));
  for (const x of [-34, 34]) rubber.push(pad(8, 1.4, 1, 0.4, 1).translate(x, -3, 33));

  for (const [name, parts] of Object.entries({ WheelLeather: leather, WheelMetal: metal, WheelSwitch: rubber, WheelMark: ink, WheelBadge: badge })) {
    for (const g of parts) {
      g.deleteAttribute('uv');
      if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
    }
    add(mergeGeometries(parts).scale(0.001, 0.001, 0.001), name);
  }
}
