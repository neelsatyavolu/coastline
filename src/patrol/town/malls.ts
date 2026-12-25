/** Strip malls: a row of separate shopfronts under one parapet, a covered walk, and a sign by the road. */
import * as THREE from 'three';
import { hash } from '../../core/noise';
import type { Lot, Town } from './layout';
import { Builder, livery, LIVERY, PART } from './parts';
import type { Instanced } from './rings';
import { SHOPS } from './signs';

/** Each shopfront is built this wide and deep, then stretched to fit. */
const UNIT = 14;
const DEPTH = 26;
const REACH = 700;
const FABRICS = [0x8c2f2a, 0x2c5a46, 0x2a4a6b, 0xb0702a, 0x5a5d60, 0x6b3d58];
const FACES = [0xe4d8c0, 0xd3c4a6, 0xc9b094, 0xe9e2d4, 0xbcae98, 0xcfd0c8];

function shopfront(style: number): THREE.BufferGeometry {
  const b = new Builder();
  const w = UNIT / 2, f = DEPTH / 2, top = [6.4, 7.4, 6.9][style]!;
  const wall = style === 1 ? PART.brick : PART.stucco;
  b.box(-w, w, 0, 5.6, -f, f, wall, style === 1 ? 0xf4ece2 : 0xffffff, 'xXzZY');
  // The parapet, taller over the sign.
  b.box(-w, w, 5.6, 6, f - 0.6, f + 0.15, PART.plain, 0xe9e4d8);
  b.box(-w * 0.72, w * 0.72, 4.3, top, f - 0.5, f + 0.12, wall, 0xffffff);
  b.box(-w * 0.75, w * 0.75, top, top + 0.2, f - 0.6, f + 0.24, PART.plain, 0xe9e4d8);
  b.sign('front', f + 0.12, -4, 4, 4.7, 6.05, 0.12);
  // The glass front: a low sill, tall panes and a pair of doors.
  b.slab('front', f, -w + 0.6, w - 0.6, 0.1, 3.35, 0.05, PART.steel, 0x2c3032);
  const panes = 8, span = UNIT - 1.4;
  for (let k = 0; k < panes; k++) {
    const x0 = -span / 2 + (k * span) / panes, x1 = x0 + span / panes;
    const doorway = k === 3 || k === 4;
    b.panel('front', f, x0 + 0.05, x1 - 0.05, doorway ? 0.14 : 0.55, doorway ? 2.4 : 2.5, 0.06, PART.shop);
    b.panel('front', f, x0 + 0.05, x1 - 0.05, 2.6, 3.25, 0.06, PART.shop);
    if (doorway) b.slab('front', f + 0.06, k === 3 ? x1 - 0.2 : x0 + 0.14, k === 3 ? x1 - 0.14 : x0 + 0.2, 0.9, 1.5, 0.08, PART.steel, 0xc8ccce);
  }
  b.box(-w, -w + 0.55, 0, 5.6, f, f + 0.35, style === 1 ? PART.stucco : PART.brick, 0xffffff, 'xXYZ');
  b.box(w - 0.55, w, 0, 5.6, f, f + 0.35, style === 1 ? PART.stucco : PART.brick, 0xffffff, 'xXYZ');
  if (style === 2) {
    // A tiled lean-to on posts instead of an awning.
    b.poly([[-w, 3.4, f + 2.6], [w, 3.4, f + 2.6], [w, 4.2, f], [-w, 4.2, f]], PART.shingle);
    b.poly([[w, 3.3, f + 2.6], [-w, 3.3, f + 2.6], [-w, 3.7, f], [w, 3.7, f]], PART.plain, 0xd8d2c4);
    b.box(-w, w, 3.25, 3.42, f + 2.5, f + 2.62, PART.plain, 0xe9e4d8);
    for (const x of [-w + 0.3, 0, w - 0.3]) b.box(x - 0.13, x + 0.13, 0.1, 3.3, f + 2.25, f + 2.5, PART.plain, 0xe9e4d8, 'xXzZ');
  } else {
    b.poly([[-w * 0.86, 3.1, f + 1.7], [w * 0.86, 3.1, f + 1.7], [w * 0.86, 4.05, f], [-w * 0.86, 4.05, f]], PART.fabric);
    b.poly([[w * 0.86, 3.08, f + 1.7], [-w * 0.86, 3.08, f + 1.7], [-w * 0.86, 4.03, f], [w * 0.86, 4.03, f]], PART.fabric);
    b.poly([[-w * 0.86, 2.82, f + 1.71], [w * 0.86, 2.82, f + 1.71], [w * 0.86, 3.1, f + 1.71], [-w * 0.86, 3.1, f + 1.71]], PART.fabric);
  }
  // The walk along the front, lamps under the eave, and plant on the roof.
  b.box(-w, w, 0, 0.12, f, f + 3, PART.concrete, 0xc2bcae, 'YZ');
  for (const x of [-4, 0, 4]) b.box(x - 0.3, x + 0.3, 3.95, 4.05, f + 0.05, f + 0.4, PART.lamp, 0xffe2b4);
  b.box(-3.2, -0.8, 5.6, 6.9, -4, -1.6, PART.steel, 0xa8adb0);
  b.box(2.4, 3.8, 5.6, 6.4, 1, 2.4, PART.steel, 0x9aa0a4);
  // Service doors and a meter box round the back.
  b.panel('back', -f, -1.5, -0.4, 0, 2.2, 0.03, PART.steel, 0x6a6f72);
  b.panel('back', -f, 2.4, 5.2, 0, 2.9, 0.03, PART.garage, 0x9da1a3);
  return b.build();
}

/** A tall sign by the road with four boards, one instance per board group. */
function pylon(): THREE.BufferGeometry {
  const b = new Builder();
  b.box(-1.9, 1.9, 0, 1, -0.45, 0.45, PART.brick, 0xffffff);
  b.box(-1.7, -1.4, 1, 7.4, -0.2, 0.2, PART.steel, 0x5b6164);
  b.box(1.4, 1.7, 1, 7.4, -0.2, 0.2, PART.steel, 0x5b6164);
  b.box(-1.95, 1.95, 7.2, 7.5, -0.35, 0.35, PART.steel, 0x5b6164);
  return b.build();
}

function board(): THREE.BufferGeometry {
  const b = new Builder();
  b.sign('front', 0.1, -1.75, 1.75, 0, 1, 0.12);
  b.sign('back', -0.1, -1.75, 1.75, 0, 1, 0.12);
  return b.build();
}

export function plantMalls(t: Town, instanced: Instanced, paint: THREE.Material): void {
  const fronts = [0, 1, 2].map((style) => instanced(shopfront(style), paint, { reach: REACH, shadow: true, extras: LIVERY }));
  const posts = instanced(pylon(), paint, { reach: REACH, shadow: true, extras: LIVERY });
  const boards = instanced(board(), paint, { reach: REACH, extras: LIVERY });
  t.lots.filter((l): l is Lot => l.kind === 'mall').forEach((m, n) => {
    const c = Math.cos(m.yaw), s = Math.sin(m.yaw);
    const units = Math.max(2, Math.round(m.hw * 2 / UNIT));
    const width = m.hw * 2 / units;
    const style = Math.floor(hash(m.seed, 81) * 3);
    const wall = FACES[Math.floor(hash(m.seed, 82) * FACES.length)]!;
    const shop = (k: number) => (Math.floor(hash(m.seed, 83) * SHOPS) + k * 7) % SHOPS;
    for (let k = 0; k < units; k++) {
      const a = (k + 0.5) * width - m.hw;
      const accent = FABRICS[(k + Math.floor(hash(m.seed, 84) * 6)) % FABRICS.length]!;
      fronts[(style + (k % 3 === 1 ? 1 : 0)) % 3]!(m.x + c * a, 0, m.z - s * a, width / UNIT, 1, m.hd * 2 / DEPTH, m.yaw, undefined,
        livery(wall, accent, shop(k) + hash(m.seed, 90 + k) * 0.98));
    }
    const pad = t.pads[n];
    if (!pad) return;
    // At the entrance end of the lot, side-on to the traffic.
    const a = m.hw - 3, out = pad.hd - 1.4;
    const x = pad.x + c * a + s * out, z = pad.z - s * a + c * out;
    posts(x, 0, z, 1, 1, 1, m.yaw + Math.PI / 2, undefined, livery(wall, 0xffffff, 0));
    for (let k = 0; k < Math.min(5, units); k++) {
      boards(x, 6.1 - k * 1.14, z, 1, 1, 1, m.yaw + Math.PI / 2, undefined, livery(wall, 0xffffff, shop(k) + 0.5));
    }
  });
}
