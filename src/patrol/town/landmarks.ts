/** The town's one-off buildings. Each is modelled at its site's own size, front to +Z, and matches the solids in `sites.ts`. */
import type * as THREE from 'three';
import { livery, LIVERY, Builder, PART } from './parts';
import type { Instanced } from './rings';
import { BOARD } from './signs';
import type { Site, SiteKind } from './sites';
import type { Town } from './layout';

const STONE = 0xd9d3c5, DARK = 0x33383b, STEEL = 0xb4babd, WHITE = 0xf1efe8, GLASSY = 0x2c3032;

/** Evenly spaced positions, centred on `mid`. */
const spread = (n: number, gap: number, mid = 0) => Array.from({ length: n }, (_, i) => mid + (i - (n - 1) / 2) * gap);

function flatRoof(b: Builder, x0: number, x1: number, z0: number, z1: number, y: number, colour = STONE) {
  b.box(x0 - 0.3, x1 + 0.3, y, y + 0.7, z0 - 0.3, z1 + 0.3, PART.concrete, colour, 'xXzZyY');
}

function flagpole(b: Builder, x: number, z: number) {
  b.box(x - 0.06, x + 0.06, 0, 11, z - 0.06, z + 0.06, PART.steel, STEEL);
  // The flag: a blue field and stripes.
  for (let k = 0; k < 6; k++) b.box(x + 0.08, x + 2.9, 9 + k * 0.3, 9.3 + k * 0.3, z - 0.015, z + 0.015, PART.plain, k % 2 ? 0xf2eee6 : 0xa62833);
  b.box(x + 0.08, x + 1.2, 9.9, 10.8, z - 0.03, z + 0.03, PART.plain, 0x25356b);
}

function police(b: Builder) {
  b.box(-17, 17, 0, 4.4, -8, 6, PART.brick, 0xffffff, 'xXzZ');
  b.box(-6, 6, 0, 8.4, -8, 8, PART.stucco, 0xffffff, 'xXzZ');
  flatRoof(b, -17, 17, -8, 6, 4.4);
  flatRoof(b, -6, 6, -8, 8, 8.4, 0x24406f);
  b.box(-17.05, 17.05, 3.5, 4, -8.05, 6.05, PART.plain, 0x24406f, 'xXzZ');
  b.sign('front', 8, -4.6, 4.6, 5.6, 7.9, 0.15);
  // A glass lobby under a canopy.
  b.slab('front', 8, -3.6, 3.6, 0.1, 3.7, 0.05, PART.steel, GLASSY);
  for (const x of spread(6, 1.15)) b.panel('front', 8, x - 0.52, x + 0.52, 0.2, 3.5, 0.06, PART.shop);
  b.box(-4.6, 4.6, 3.8, 4.1, 8, 10.2, PART.plain, 0x24406f);
  for (const x of [-4.2, 4.2]) b.box(x - 0.15, x + 0.15, 0, 3.8, 9.7, 10, PART.steel, STEEL);
  for (const x of [...spread(3, 3, -11.5), ...spread(3, 3, 11.5)]) b.window('front', 6, x, 1.1, 1.8, 1.8);
  for (const side of ['left', 'right'] as const) for (const z of [-5, -1.5, 2]) b.window(side, side === 'left' ? -17 : 17, z, 1.1, 1.6, 1.6);
  for (const x of [-14, -10.5, 10.5, 14]) b.garage('back', -8, x, 3);
  // The radio mast and dish on the roof.
  b.box(3.9, 4.1, 9.1, 17, -5.1, -4.9, PART.steel, STEEL);
  b.box(3.2, 4.8, 13, 13.1, -5.05, -4.95, PART.steel, STEEL);
  b.box(3.85, 4.15, 17, 17.3, -5.15, -4.85, PART.lamp, 0xff3020);
  b.box(-4, -1.5, 9.1, 10.6, -5, -2.8, PART.steel, 0xa8adb0);
  for (const x of [-4.4, 4.4]) b.box(x - 0.2, x + 0.2, 4.4, 4.9, 8, 8.35, PART.lamp, 0x5a90ff);
  flagpole(b, -9.5, 8.2);
}

function school(b: Builder) {
  b.box(-32, 32, 0, 7.2, -10, 6, PART.brick, 0xffffff, 'xXzZ');
  b.box(-32, -14, 0, 8.2, 6, 13, PART.brick, 0xf4ece2, 'xXzZ');
  flatRoof(b, -32, 32, -10, 6, 7.2);
  flatRoof(b, -32, -14, 6, 13, 8.2);
  b.box(-14, 32, 3.5, 3.8, 6, 6.12, PART.concrete, STONE, 'YyZ');
  for (const y of [0.9, 4.4]) {
    for (const x of spread(9, 4.4, 13)) if (y > 3 || Math.abs(x) > 3) b.window('front', 6, x, y, 2.8, 1.9);
    for (const x of spread(11, 5.4)) b.window('back', -10, x, y, 2.8, 1.9);
    b.window('right', 32, -4, y, 2.6, 1.9);
    b.window('right', 32, 2, y, 2.6, 1.9);
  }
  // The gym has high windows and the school's name.
  for (const x of spread(4, 4, -23)) b.window('front', 13, x, 6.1, 2.6, 1.3);
  b.sign('front', 13, -29.5, -16.5, 2.6, 5.2, 0.1);
  b.box(-4.5, 4.5, 3.6, 4.4, 6, 9.6, PART.plain, 0xe9e4d8);
  for (const x of [-4, -1.4, 1.4, 4]) b.box(x - 0.2, x + 0.2, 0, 3.6, 9, 9.4, PART.plain, 0xe9e4d8);
  for (const x of [-1.1, 1.1]) b.panel('front', 6, x - 1, x + 1, 0.1, 2.6, 0.05, PART.shop);
  flagpole(b, 7.5, 11.5);
}

function fire(b: Builder) {
  b.box(-12, 7.5, 0, 6, -8, 8, PART.brick, 0xffffff, 'xXzZ');
  b.box(7.5, 12, 0, 11.5, -2, 6, PART.brick, 0xfff2ea, 'xXzZ');
  b.box(7.5, 12, 0, 4, -8, -2, PART.brick, 0xffffff, 'xXzZY');
  flatRoof(b, -12, 7.5, -8, 8, 6);
  flatRoof(b, 7.5, 12, -2, 6, 11.5);
  for (const x of spread(3, 6, -2.2)) {
    b.slab('front', 8, x - 2.4, x + 2.4, 0, 4.3, 0.05, PART.concrete, STONE);
    b.panel('front', 8, x - 2.1, x + 2.1, 0, 4.05, 0.06, PART.garage, 0xb3231c);
  }
  b.sign('front', 8, -8, 3.6, 4.55, 5.9, 0.12);
  for (const y of [1, 4.4, 8]) b.window('front', 6, 9.75, y, 1.5, 1.7);
  b.window('right', 12, 2, 4.4, 1.5, 1.7);
  flagpole(b, 13.2, 7.4);
}

function library(b: Builder) {
  b.box(-13, 13, 0, 6.4, -8, 5, PART.stucco, 0xffffff, 'xXzZ');
  b.box(-13.4, 13.4, 6.4, 7.2, -8.4, 6.4, PART.concrete, STONE, 'xXyYzZ');
  b.gable(-6.5, 6.5, 2, 6.4, 7.2, 2, 'z', PART.stucco, 0.3);
  b.box(-7.5, 7.5, 0, 0.45, 5, 8, PART.concrete, STONE);
  for (const x of spread(6, 2.5)) {
    b.box(x - 0.3, x + 0.3, 0.45, 6.4, 5.6, 6.2, PART.plain, WHITE, 'xXzZ');
    b.box(x - 0.42, x + 0.42, 5.9, 6.4, 5.5, 6.3, PART.plain, WHITE);
  }
  for (const x of [-10, 10]) b.window('front', 5, x, 1, 3, 4);
  b.panel('front', 5, -1.4, 1.4, 0.45, 3.4, 0.05, PART.shop);
  b.sign('front', 6.4, -4, 4, 6.42, 7.1, 0.03);
  for (const side of ['left', 'right'] as const) for (const z of [-5, 0]) b.window(side, side === 'left' ? -13 : 13, z, 1, 2.2, 4);
}

function church(b: Builder) {
  b.box(-6, 6, 0, 5.4, -12, 10, PART.siding, 0xffffff, 'xXzZ');
  b.gable(-6, 6, -12, 10, 5.4, 5.6, 'z', PART.siding, 0.4);
  b.box(-2, 2, 0, 13, 9.5, 13.5, PART.siding, 0xffffff, 'xXzZ');
  b.box(-2.3, 2.3, 13, 13.4, 9.2, 13.8, PART.plain, WHITE);
  b.box(-1.6, 1.6, 13.4, 15.6, 9.9, 13.1, PART.plain, WHITE, 'xXzZ');
  for (const side of ['front', 'back'] as const) b.panel(side, side === 'front' ? 13.1 : 9.9, -0.9, 0.9, 13.7, 15.2, 0.03, PART.plain, DARK);
  // The spire and its cross.
  const tip = [0, 23, 11.5] as const, base = [[-1.9, 9.6], [1.9, 9.6], [1.9, 13.4], [-1.9, 13.4]] as const;
  base.forEach(([x, z], k) => {
    const [nx, nz] = base[(k + 1) % 4]!;
    b.poly([[nx, 15.6, nz], [x, 15.6, z], tip], PART.shingle);
  });
  b.box(-0.07, 0.07, 22.8, 24.8, 11.43, 11.57, PART.plain, WHITE);
  b.box(-0.55, 0.55, 23.9, 24.05, 11.43, 11.57, PART.plain, WHITE);
  // Double doors up two steps, a tall window over them and one each side of the tower.
  b.box(-2.4, 2.4, 0, 0.18, 13.5, 15.3, PART.concrete, STONE);
  b.box(-2, 2, 0.18, 0.36, 13.5, 14.6, PART.concrete, STONE);
  b.slab('front', 13.5, -1.25, 1.25, 0.36, 3.15, 0.08, PART.plain, WHITE);
  for (const x of [-0.53, 0.53]) b.panel('front', 13.5, x - 0.5, x + 0.5, 0.36, 2.9, 0.1, PART.door);
  b.window('front', 13.5, 0, 5.2, 1.3, 3.4);
  for (const x of [-4, 4]) b.window('front', 10, x, 1.6, 1.1, 3);
  b.box(-2.08, 2.08, 9.6, 9.8, 9.42, 13.58, PART.plain, WHITE);
  for (const side of ['left', 'right'] as const) for (const z of spread(5, 4, -1)) b.window(side, side === 'left' ? -6 : 6, z, 1.3, 1, 3);
  // The notice board on the lawn.
  b.box(7.5, 11.5, 0, 0.6, 11, 11.6, PART.brick);
  b.sign('front', 11.4, 7.7, 11.3, 0.7, 1.8, 0.1);
}

function gas(b: Builder) {
  b.box(-16, 16, 0, 0.07, -14, 14, PART.concrete, 0x9d9a92, 'YxXzZ');
  // The shop.
  b.box(-10, 10, 0, 4.2, -13.5, -4.5, PART.stucco, 0xffffff, 'xXzZ');
  flatRoof(b, -10, 10, -13.5, -4.5, 4.2, 0xe2711d);
  b.slab('front', -4.5, -9.4, 9.4, 0.1, 3.1, 0.05, PART.steel, GLASSY);
  for (const x of spread(11, 1.68)) b.panel('front', -4.5, x - 0.78, x + 0.78, 0.45, 2.9, 0.06, PART.shop);
  // The canopy over the pumps, its fascia lit along the edge.
  b.box(-11, 11, 5, 5.9, -1, 9, PART.plain, WHITE, 'xXyYzZ');
  b.box(-11.06, 11.06, 5.12, 5.42, -1.06, 9.06, PART.lamp, 0xff3a2a, 'xXzZ');
  for (const x of [-7.5, -2.5, 2.5, 7.5]) for (const z of [1.5, 6.5]) b.box(x - 0.6, x + 0.6, 4.96, 5.02, z - 0.6, z + 0.6, PART.lamp, 0xfff2d8, 'y');
  for (const x of [-5, 5]) {
    b.box(x - 0.2, x + 0.2, 0, 5, 3.8, 4.2, PART.steel, STEEL);
    b.box(x - 0.9, x + 0.9, 0.07, 0.25, 1.6, 6.4, PART.concrete, STONE);
    for (const z of [2.6, 5.4]) {
      b.box(x - 0.42, x + 0.42, 0.25, 2.1, z - 0.35, z + 0.35, PART.plain, 0xf0eee8);
      b.box(x - 0.44, x + 0.44, 1.5, 2.15, z - 0.37, z + 0.37, PART.plain, 0xc8102e);
      for (const s of [-1, 1]) b.box(x + s * 0.43 - 0.02, x + s * 0.43 + 0.02, 1, 1.35, z - 0.2, z + 0.2, PART.lamp, 0xbfe6d0);
    }
  }
  b.sign('front', 9, -3.4, 3.4, 5.05, 5.85, 0.08);
  // The price sign's frame at the corner.
  for (const x of [12.2, 15]) b.box(x - 0.14, x + 0.14, 0, 7.4, 12.6, 12.9, PART.steel, STEEL);
}

function diner(b: Builder) {
  b.box(-11, 11, 0, 0.9, -4.8, 4.8, PART.plain, 0xb22a2a, 'xXzZ');
  b.box(-11, 11, 0.9, 3.4, -4.8, 4.8, PART.steel, 0xc9ced1, 'xXzZ');
  b.box(-11.25, 11.25, 3.4, 3.65, -5.05, 5.05, PART.lamp, 0xff5a7a, 'xXyzZ');
  b.box(-11.1, 11.1, 3.65, 4.1, -4.9, 4.9, PART.steel, 0xd4d9dc);
  b.box(-9.6, 9.6, 4.1, 4.5, -3.4, 3.4, PART.steel, 0xc3c8cb);
  for (const x of spread(12, 1.7)) if (Math.abs(x) > 1.4) b.panel('front', 4.8, x - 0.74, x + 0.74, 1.05, 2.9, 0.04, PART.shop);
  for (const side of ['left', 'right'] as const) for (const z of spread(4, 1.9)) b.panel(side, side === 'left' ? -11 : 11, z - 0.8, z + 0.8, 1.05, 2.9, 0.04, PART.shop);
  b.box(-1.7, 1.7, 0, 3.4, 4.8, 6, PART.steel, 0xd4d9dc);
  b.panel('front', 6, -0.9, 0.9, 0.1, 2.5, 0.04, PART.shop);
  b.box(-4.2, -3.9, 4.1, 5, 3, 3.3, PART.steel, DARK);
  b.box(3.9, 4.2, 4.1, 5, 3, 3.3, PART.steel, DARK);
  b.sign('front', 3.1, -4.6, 4.6, 4.9, 7.1, 0.25);
  b.sign('back', 3.1, -4.6, 4.6, 4.9, 7.1, 0.25);
}

function tower(b: Builder) {
  const ring = (y: number, r: number) => Array.from({ length: 16 }, (_, k) => {
    const a = -k / 16 * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r] as const;
  });
  const skin = [[20, 0.6], [21.6, 4.4], [23, 5.6], [28, 5.6], [29.6, 4.6], [31.2, 0.3]] as const;
  for (let k = 0; k < skin.length - 1; k++) {
    const [y0, r0] = skin[k]!, [y1, r1] = skin[k + 1]!;
    const low = ring(y0, r0), high = ring(y1, r1);
    const colour = k === 2 ? 0x8fb4c4 : 0xdfe6e6;
    low.forEach((p, i) => b.poly([p, low[(i + 1) % 16]!, high[(i + 1) % 16]!, high[i]!], PART.steel, colour));
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    // Legs lean in from the ground to the tank.
    const foot = [x * 4, 0, z * 4] as const, top = [x * 3.4, 22.4, z * 3.4] as const, w = 0.26;
    for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const at = (p: readonly [number, number, number], e: number): [number, number, number] => [p[0] + dx * w - dz * w * e, p[1], p[2] + dz * w + dx * w * e];
      b.poly([at(foot, 1), at(foot, -1), at(top, -1), at(top, 1)].reverse(), PART.steel, 0xc3cacb);
      b.poly([at(foot, 1), at(foot, -1), at(top, -1), at(top, 1)], PART.steel, 0xc3cacb);
    }
  }
  for (const y of [7, 14.5]) {
    const r = 4 - y * 0.027;
    b.box(-r, r, y, y + 0.2, -r - 0.1, -r + 0.1, PART.steel, 0xc3cacb);
    b.box(-r, r, y, y + 0.2, r - 0.1, r + 0.1, PART.steel, 0xc3cacb);
    b.box(-r - 0.1, -r + 0.1, y, y + 0.2, -r, r, PART.steel, 0xc3cacb);
    b.box(r - 0.1, r + 0.1, y, y + 0.2, -r, r, PART.steel, 0xc3cacb);
  }
  b.box(-0.6, 0.6, 0, 20.4, -0.6, 0.6, PART.steel, 0xdfe6e6, 'xXzZ');
  b.box(-0.15, 0.15, 31.2, 31.6, -0.15, 0.15, PART.lamp, 0xff3020);
}

function bench(b: Builder, x: number, z: number) {
  b.box(x - 0.9, x + 0.9, 0.42, 0.5, z - 0.22, z + 0.22, PART.plain, 0x7a5a3c);
  b.box(x - 0.9, x + 0.9, 0.6, 0.95, z - 0.27, z - 0.22, PART.plain, 0x7a5a3c);
  for (const s of [-0.75, 0.75]) b.box(x + s - 0.05, x + s + 0.05, 0, 0.9, z - 0.22, z + 0.15, PART.steel, DARK);
}

function playground(b: Builder) {
  b.box(-15, 15, 0, 0.05, -8, 8, PART.concrete, 0xc79f6a, 'YxXzZ');
  b.box(-15.2, 15.2, 0, 0.18, 8, 8.2, PART.plain, 0x7d5f42);
  b.box(-15.2, 15.2, 0, 0.18, -8.2, -8, PART.plain, 0x7d5f42);
  // A climbing tower with a roof and a slide.
  for (const x of [-10.4, -7.6]) for (const z of [-1.4, 1.4]) b.box(x - 0.08, x + 0.08, 0, 3.4, z - 0.08, z + 0.08, PART.plain, 0x2f6db0);
  b.box(-10.5, -7.5, 1.5, 1.62, -1.5, 1.5, PART.plain, 0xe0b03a);
  b.gable(-10.5, -7.5, -1.5, 1.5, 3.4, 1, 'x', PART.plain, 0.2);
  for (const s of [0, 1]) {
    const slide = [[-7.5, 1.6, -0.45], [-7.5, 1.6, 0.45], [-3.6, 0.2, 0.45], [-3.6, 0.2, -0.45]] as const;
    b.poly(s ? [...slide].reverse() : slide, PART.steel, 0xd8412f);
  }
  // Swings.
  for (const x of [2, 8.4]) for (const s of [-1, 1]) {
    const leg = [[x - 0.05, 0, s * 1.3], [x + 0.05, 0, s * 1.3], [x + 0.05, 2.9, 0], [x - 0.05, 2.9, 0]] as const;
    b.poly(leg, PART.steel, 0xd8412f);
    b.poly([...leg].reverse(), PART.steel, 0xd8412f);
  }
  b.box(2, 8.4, 2.85, 2.97, -0.06, 0.06, PART.steel, 0xd8412f);
  for (const x of [3.2, 5.2, 7.2]) {
    for (const s of [-0.24, 0.24]) b.box(x + s - 0.012, x + s + 0.012, 0.6, 2.85, -0.012, 0.012, PART.steel, STEEL);
    b.box(x - 0.28, x + 0.28, 0.55, 0.62, -0.12, 0.12, PART.plain, DARK);
  }
  for (const x of [-12, 0, 12]) bench(b, x, 10.4);
  b.box(-20, 20, 0, 0.05, 11.4, 13.2, PART.concrete, 0xc2bcae, 'YxXzZ');
}

function court(b: Builder) {
  b.box(-16, 16, 0, 0.06, -10, 10, PART.concrete, 0x4d7f78, 'YxXzZ');
  b.box(-14.2, 14.2, 0.06, 0.075, -7.6, 7.6, PART.concrete, 0xb0583c, 'Y');
  const line = (x0: number, x1: number, z0: number, z1: number) => b.box(x0, x1, 0.075, 0.095, z0, z1, PART.plain, WHITE, 'Y');
  line(-14.2, 14.2, -7.65, -7.55); line(-14.2, 14.2, 7.55, 7.65); line(-0.05, 0.05, -7.6, 7.6);
  for (const s of [-1, 1]) {
    line(s * 14.2 - 0.05, s * 14.2 + 0.05, -7.6, 7.6);
    line(Math.min(s * 14.2, s * 8.4), Math.max(s * 14.2, s * 8.4), -2.45, -2.35);
    line(Math.min(s * 14.2, s * 8.4), Math.max(s * 14.2, s * 8.4), 2.35, 2.45);
    line(s * 8.4 - 0.05, s * 8.4 + 0.05, -2.4, 2.4);
    b.box(s * 14 - 0.1, s * 14 + 0.1, 0, 3.6, -0.1, 0.1, PART.steel, DARK);
    b.box(Math.min(s * 14, s * 13), Math.max(s * 14, s * 13), 3.4, 3.55, -0.06, 0.06, PART.steel, DARK);
    b.box(s * 13 - 0.04, s * 13 + 0.04, 2.9, 4, -0.9, 0.9, PART.plain, WHITE);
    b.box(s * 12.5 - 0.25, s * 12.5 + 0.25, 3.02, 3.07, -0.25, 0.25, PART.steel, 0xe2611d);
  }
  for (const x of [-9, 9]) bench(b, x, 11);
}

type Built = Exclude<SiteKind, 'vineyard'>;
const MODELS: Record<Built, { readonly build: (b: Builder) => void; readonly board: number; readonly wall: number; readonly roof: number }> = {
  police: { build: police, board: BOARD.police, wall: 0xe6e1d5, roof: 0x4d5357 },
  school: { build: school, board: BOARD.school, wall: 0xe2d6c0, roof: 0x5b5f63 },
  fire: { build: fire, board: BOARD.fire, wall: 0xe2d6c0, roof: 0x5b5f63 },
  library: { build: library, board: BOARD.library, wall: 0xe4dcc8, roof: 0x6b7a5e },
  church: { build: church, board: BOARD.church, wall: 0xf4f2ec, roof: 0x4f5459 },
  gas: { build: gas, board: BOARD.gas, wall: 0xe9e2d2, roof: 0x4f5459 },
  diner: { build: diner, board: BOARD.diner, wall: 0xd8dcde, roof: 0x4f5459 },
  tower: { build: tower, board: 0, wall: 0xdfe6e6, roof: 0x8fb4c4 },
  playground: { build: playground, board: 0, wall: 0xe0b03a, roof: 0x2f6db0 },
  court: { build: court, board: 0, wall: 0xffffff, roof: 0xffffff },
};

/** A pole sign beside a gas station's or a mini mart's way in, showing whichever board its livery picks. */
function poleBoard(): THREE.BufferGeometry {
  const b = new Builder();
  for (const side of ['front', 'back'] as const) b.sign(side, side === 'front' ? 0.02 : -0.02, -1.6, 1.6, 0, 1.3, 0.12);
  return b.build();
}

export function plantLandmarks(t: Town, instanced: Instanced, paint: THREE.Material): void {
  const boards = instanced(poleBoard(), paint, { reach: 700, extras: LIVERY });
  for (const [kind, model] of Object.entries(MODELS)) {
    const b = new Builder();
    model.build(b);
    const put = instanced(b.build(), paint, { reach: kind === 'tower' ? undefined : 900, shadow: true, extras: LIVERY });
    for (const site of t.sites as readonly Site[]) {
      if (site.kind !== kind) continue;
      const colours = (board: number) => livery(model.wall, model.roof, board + 0.35);
      put(site.x, 0, site.z, 1, 1, 1, site.yaw, undefined, colours(model.board));
      if (site.kind !== 'gas') continue;
      const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
      for (const [y, board] of [[6, BOARD.gas], [4.55, BOARD.price], [3.1, BOARD.mart]] as const) {
        const x = 13.6, z = 12.75;
        boards(site.x + c * x + s * z, y, site.z - s * x + c * z, 1, 1, 1, site.yaw + Math.PI / 2, undefined, colours(board));
      }
    }
  }
}
