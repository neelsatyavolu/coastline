/**
 * The town's house designs, each built once on a lot 14.5 m wide and 11.5 m deep, front to +Z,
 * with the garage on the right. Whatever a design leaves open in its footprint is a porch or
 * a patio, because the whole footprint is solid to cars.
 */
import type * as THREE from 'three';
import { Builder, PART, type Part } from './parts';

export const HOUSE_W = 14.5;
export const HOUSE_D = 11.5;
const L = -7.25, R = 7.25, B = -5.75, F = 5.75;
const WHITE = 0xf1efe8, WOOD = 0x8a6a4a, STONE = 0xb9b2a4;

interface Shape { readonly storeys: 1 | 2; readonly build: (b: Builder) => void }

const floorSlab = (b: Builder, x0 = L, x1 = R, z0 = B, z1 = F) => b.box(x0 - 0.05, x1 + 0.05, 0, 0.2, z0 - 0.05, z1 + 0.05, PART.concrete, 0xb0aaa0);

function posts(b: Builder, xs: readonly number[], z: number, y: number, width = 0.16) {
  for (const x of xs) {
    b.box(x - width / 2, x + width / 2, 0.2, y, z - width / 2, z + width / 2, PART.plain, WHITE, 'xXzZ');
    b.box(x - width, x + width, 0.2, 0.5, z - width, z + width, PART.plain, WHITE);
  }
}

function railing(b: Builder, x0: number, x1: number, z: number) {
  b.box(x0, x1, 1.02, 1.1, z - 0.04, z + 0.04, PART.plain, WHITE);
  b.box(x0, x1, 0.32, 0.38, z - 0.03, z + 0.03, PART.plain, WHITE);
  for (let x = x0 + 0.2; x < x1; x += 0.3) b.box(x - 0.02, x + 0.02, 0.38, 1.02, z - 0.02, z + 0.02, PART.plain, WHITE, 'xXZ');
}

function steps(b: Builder, x: number, z: number) {
  b.box(x - 0.9, x + 0.9, 0, 0.1, z, z + 0.7, PART.concrete, STONE);
}

/** Two rows of windows, or one, along a wall. */
function row(b: Builder, side: 'left' | 'right' | 'back', plane: number, us: readonly number[], y: number, w = 1.2) {
  for (const u of us) b.window(side, plane, u, y, w);
}

function patio(b: Builder) {
  b.slab('back', B, -2.4, 0.4, 0.2, 2.45, 0.05);
  b.panel('back', B, -2.3, -1.05, 0.25, 2.35, 0.06, PART.glass);
  b.panel('back', B, -0.95, 0.3, 0.25, 2.35, 0.06, PART.glass);
}

function chimney(b: Builder, x: number, z: number, top: number) {
  b.box(x - 0.5, x + 0.5, 0, top, z - 0.4, z + 0.4, PART.brick);
  b.box(x - 0.6, x + 0.6, top, top + 0.18, z - 0.5, z + 0.5, PART.concrete, STONE);
  b.box(x - 0.2, x + 0.2, top + 0.18, top + 0.5, z - 0.2, z + 0.2, PART.plain, 0x6d4a38);
}

/** A long low house: the garage stands forward under its own gable, with a porch beside it. */
const ranch: Shape = { storeys: 1, build(b) {
  floorSlab(b);
  b.box(L, R, 0.2, 3.2, B, 3.2, PART.siding, 0xffffff, 'xXzZ');
  b.box(1, R, 0.2, 3.2, 3.2, F, PART.siding, 0xffffff, 'xXZ');
  b.gable(L, R, B, 3.2, 3.2, 2, 'x');
  b.gable(1, R, 0, F, 3.2, 1.75, 'z');
  b.garage('front', F, 4.1);
  b.panel('front', F, 3.7, 4.5, 3.7, 4.2, 0.03, PART.plain, WHITE);
  // Brick below the front windows.
  b.box(L - 0.02, 1, 0.2, 1, 3.2, 3.3, PART.brick, 0xffffff, 'xYZ');
  b.door('front', 3.2, -0.6);
  b.window('front', 3.2, -5.3, 1.05, 1.9, 1.4, 0x32434d);
  b.window('front', 3.2, -2.6, 1.05, 1.2, 1.4);
  // The porch: the main roof carried forward on posts.
  b.poly([[L - 0.35, 2.62, F + 0.1], [1, 2.62, F + 0.1], [1, 3.62, 3], [L - 0.35, 3.62, 3]], PART.shingle);
  b.poly([[1, 2.5, F + 0.1], [L - 0.35, 2.5, F + 0.1], [L - 0.35, 3.2, 3.1], [1, 3.2, 3.1]], PART.plain, 0xd8d4ca);
  b.box(L - 0.35, 1, 2.46, 2.64, F, F + 0.12, PART.plain, WHITE);
  posts(b, [L + 0.2, -4.7, -2, 0.7], F - 0.15, 2.5);
  railing(b, L + 0.2, -2, F - 0.15);
  steps(b, -0.6, F);
  row(b, 'left', L, [-3.6, 0.6], 1.05);
  row(b, 'right', R, [-3.4], 1.05);
  row(b, 'back', B, [-5.4, 2.6, 5.4], 1.05);
  patio(b);
  chimney(b, -3.4, -1.3, 5.7);
} };

/** A stucco bungalow under a wide hipped roof. */
const bungalow: Shape = { storeys: 1, build(b) {
  floorSlab(b);
  const wall = PART.stucco;
  b.box(L, R, 0.2, 3.1, B, 2.4, wall, 0xffffff, 'xXzZ');
  b.box(1.2, R, 0.2, 3.1, 2.4, F, wall, 0xffffff, 'xXZ');
  b.box(L, -3, 0.2, 3.1, 2.4, 4.6, wall, 0xffffff, 'xXZ');
  b.hip(L, R, B, F, 3.1, 2.5);
  b.garage('front', F, 4.2);
  b.door('front', 2.4, -0.1);
  b.window('front', 2.4, -1.9, 0.95, 1.1, 1.5);
  b.window('front', 4.6, -5.1, 0.95, 2.4, 1.5);
  // An arched entry reads as two square piers and a beam.
  posts(b, [-2.6, 0.8], F - 0.2, 2.7, 0.34);
  b.box(-3, 1.2, 2.7, 3.1, F - 0.4, F, wall);
  b.box(-6.9, -3.3, 0.2, 0.75, 4.75, 5.35, PART.brick);
  b.box(-6.8, -3.4, 0.6, 1, 4.85, 5.25, PART.plain, 0x4c6a30);
  row(b, 'left', L, [-3.4, 1], 1.05);
  row(b, 'right', R, [-3.4, 0], 1.05);
  row(b, 'back', B, [-5.2, 3, 5.6], 1.05);
  patio(b);
} };

/** A steep-roofed cottage with dormers, brick to the sills. */
const cottage: Shape = { storeys: 1, build(b) {
  floorSlab(b);
  b.box(L, 1.6, 0.2, 3, B, 3.6, PART.brick, 0xffffff, 'xXzZ');
  b.box(1.6, R, 0.2, 2.9, -3.5, F, PART.siding, 0xffffff, 'xXzZ');
  b.box(1.6, R, 0, 0.3, B, -3.5, PART.concrete, STONE);
  b.gable(L, 1.6, B, 3.6, 3, 3.6, 'x', PART.siding, 0.45);
  b.gable(1.6, R, -3.5, F, 2.9, 2.1, 'z', PART.siding, 0.4);
  b.garage('front', F, 4.4);
  for (const x of [-5.2, -1.4]) {
    b.box(x - 0.95, x + 0.95, 3.4, 5.1, 0.4, 2.8, PART.siding, 0xffffff, 'xXZ');
    b.gable(x - 0.95, x + 0.95, 0, 2.8, 5.1, 0.85, 'z', PART.siding, 0.22);
    b.window('front', 2.8, x, 3.85, 1, 1.1);
  }
  b.door('front', 3.6, -0.6);
  b.gable(-1.8, 0.6, 3.6, F - 0.3, 2.55, 0.8, 'z', PART.siding, 0.2);
  posts(b, [-1.7, 0.5], F - 0.5, 2.55);
  b.box(-1.9, 0.7, 0, 0.2, 3.6, F, PART.concrete, STONE);
  steps(b, -0.6, F);
  b.window('front', 3.6, -4.6, 0.95, 2.6, 1.45, 0x5a2b26);
  // A clipped hedge fills the bed under the window.
  b.box(-6.9, -2.4, 0, 0.8, 4.1, 5, PART.plain, 0x47632c);
  row(b, 'left', L, [-3.4, 1], 1.05);
  b.window('left', L, -1.1, 4, 1.1);
  row(b, 'right', R, [-1.6, 2.2], 1.05);
  row(b, 'back', B, [-5.4], 1.05);
  patio(b);
  chimney(b, 1, -3.4, 7);
} };

/** Two full storeys beside a lower garage wing. */
const colonial: Shape = { storeys: 2, build(b) {
  floorSlab(b);
  b.box(L, 1.4, 0.2, 6, B, 4.2, PART.siding, 0xffffff, 'xXzZ');
  b.box(1.4, R, 0.2, 3, -3.6, F, PART.siding, 0xffffff, 'XzZ');
  b.box(1.4, 1.45, 0.2, 3, 4.2, F, PART.siding, 0xffffff, 'x');
  b.box(1.4, R, 0, 0.3, B, -3.6, PART.concrete, STONE);
  b.gable(L, 1.4, B, 4.2, 6, 2.5, 'x');
  b.gable(1.4, R, -3.6, F, 3, 2, 'z');
  b.garage('front', F, 4.35);
  b.door('front', 4.2, -2.9);
  for (const x of [-5.6, -0.2]) {
    b.window('front', 4.2, x, 1.05, 1.15, 1.5, 0x26333c);
    b.window('front', 4.2, x, 3.95, 1.15, 1.35, 0x26333c);
  }
  b.window('front', 4.2, -2.9, 3.95, 1.15, 1.35, 0x26333c);
  // A portico over the door.
  b.gable(-4.2, -1.6, 4.2, F, 2.85, 0.75, 'z', PART.plain, 0.18);
  posts(b, [-4, -1.8], F - 0.2, 2.85, 0.2);
  steps(b, -2.9, F);
  b.box(-6.9, -4.5, 0, 0.7, 4.6, 5.4, PART.plain, 0x47632c);
  for (const y of [1.05, 3.95]) {
    row(b, 'left', L, [-3.6, 1.8], y);
    row(b, 'back', B, y > 3 ? [-5.4, -2.6, 0] : [-5.4], y);
  }
  b.window('right', 1.4, 0, 4.1, 1.1, 1.2);
  row(b, 'right', R, [-1, 2.6], 1.05);
  patio(b);
  chimney(b, L - 0.1, -0.8, 9);
} };

/** A two-storey family house: hipped roof, the garage forward with a room over it. */
const family: Shape = { storeys: 2, build(b) {
  floorSlab(b);
  b.box(L, R, 0.2, 5.9, B, 2.8, PART.stucco, 0xffffff, 'xXzZ');
  b.box(0.9, R, 0.2, 3, 2.8, F, PART.brick, 0xffffff, 'xXZ');
  b.box(1.3, 6.85, 3, 5.7, 2.8, 4.9, PART.siding, 0xffffff, 'xXZ');
  b.hip(L, R, B, 2.8, 5.9, 2.5);
  b.gable(1.3, 6.85, 0, 4.9, 5.7, 1.7, 'z', PART.siding, 0.4);
  // The lean-to over the garage and round the porch.
  b.poly([[L - 0.3, 2.95, F + 0.35], [R + 0.3, 2.95, F + 0.35], [R + 0.3, 3.75, 2.7], [L - 0.3, 3.75, 2.7]], PART.shingle);
  b.poly([[R + 0.3, 2.82, F + 0.35], [L - 0.3, 2.82, F + 0.35], [L - 0.3, 3.1, 2.8], [R + 0.3, 3.1, 2.8]], PART.plain, 0xd8d4ca);
  b.box(L - 0.3, R + 0.3, 2.78, 2.98, F + 0.25, F + 0.37, PART.plain, WHITE);
  b.garage('front', F, 4.1);
  b.door('front', 2.8, -0.4);
  b.window('front', 2.8, -4.2, 0.85, 2.7, 1.6);
  b.window('front', 4.9, 4.1, 3.95, 2.2, 1.3, 0x3d4a40);
  b.window('front', 2.8, -5.3, 4.2, 1.1, 1.2);
  b.window('front', 2.8, -2, 4.2, 1.1, 1.2);
  posts(b, [L + 0.2, -3.4, 0.5], F - 0.1, 2.82, 0.2);
  railing(b, L + 0.2, -1.7, F - 0.1);
  steps(b, -0.6, F);
  for (const y of [1.05, 3.95]) {
    row(b, 'left', L, [-3.4, 0.4], y);
    row(b, 'right', R, [-3.4, 0.4], y);
    row(b, 'back', B, y > 3 ? [-5.2, -1, 3.2, 5.6] : [-5.2, 3.2, 5.6], y);
  }
  patio(b);
} };

/** A flat-roofed modern house of overlapping boxes, timber and big panes. */
const modern: Shape = { storeys: 2, build(b) {
  floorSlab(b);
  const flat = (x0: number, x1: number, z0: number, z1: number, y: number) => {
    b.box(x0 - 0.35, x1 + 0.35, y, y + 0.32, z0 - 0.35, z1 + 0.35, PART.plain, 0x3d4042, 'xXyYzZ');
  };
  b.box(L, 1.2, 0.2, 6, B, 3, PART.stucco, 0xffffff, 'xXzZ');
  b.box(1.2, R, 0.2, 3.1, B, F, PART.stucco, 0xffffff, 'xXzZ');
  flat(L, 1.2, B, 3, 6);
  flat(1.2, R, B, F, 3.1);
  // Timber cladding round the garage and up the stair.
  b.slab('front', F, 1.2, R, 0.2, 3.05, 0.03, PART.siding, WOOD);
  b.garage('front', F + 0.03, 4.25);
  b.slab('front', 3, -1.7, 1.2, 0.2, 6, 0.06, PART.brick, 0xb8b4b0);
  b.door('front', 3.06, 0.1);
  b.panel('front', 3.06, -1.3, -0.95, 0.3, 5.6, 0.02, PART.glass);
  for (const [y, h] of [[0.5, 2.2], [3.5, 1.9]] as const) {
    b.slab('front', 3, -6.8, -2.1, y - 0.08, y + h + 0.08, 0.05, PART.plain, 0x2d3032);
    for (let x = -6.7; x < -2.3; x += 1.15) b.panel('front', 3, x, x + 1.08, y, y + h, 0.06, PART.glass);
  }
  // A terrace under a canopy fills the corner.
  b.box(L - 0.2, 1.2, 2.95, 3.15, 3, F, PART.plain, 0x3d4042, 'xXyYzZ');
  posts(b, [L + 0.1], F - 0.2, 2.95, 0.14);
  b.box(-6.9, -2.2, 0.2, 0.7, 4.9, 5.5, PART.concrete, STONE);
  b.box(-6.8, -2.3, 0.6, 1, 5, 5.4, PART.plain, 0x587339);
  steps(b, 0.1, F);
  for (const y of [1.05, 3.95]) row(b, 'left', L, [-3.6, 0.2], y, 1.6);
  row(b, 'right', R, [-3, 1.4], 1.2, 1.7);
  b.window('right', 1.2, -1.4, 4, 2.2, 1.3);
  row(b, 'back', B, [-5.2, 3.6], 1.05, 1.7);
  row(b, 'back', B, [-5, -1.4], 3.95, 1.7);
  patio(b);
} };

export const SHAPES: readonly Shape[] = [ranch, bungalow, cottage, colonial, family, modern];

/** A design's geometry, or its mirror image with the garage on the left. */
export function houseGeometry(shape: number, mirrored: boolean): THREE.BufferGeometry {
  const b = new Builder(mirrored ? -1 : 1);
  SHAPES[shape]!.build(b);
  return b.build();
}

/** What a house looks like from across the neighbourhood: its walls and a roof. */
export function farHouseGeometry(storeys: 1 | 2): THREE.BufferGeometry {
  const b = new Builder();
  const top = storeys === 2 ? 5.9 : 3.1;
  const wall: Part = PART.siding;
  b.box(L, R, 0, top, B, 4.2, wall, 0xffffff, 'xXzZ');
  b.box(1, R, 0, 3, 4.2, F, wall, 0xffffff, 'xXZ');
  b.gable(L, R, B, 4.2, top, 2.3, 'x', wall);
  for (let k = 0; k < storeys; k++) {
    for (const x of [-5.3, -2.2]) b.panel('front', 4.2, x - 0.8, x + 0.8, 1 + k * 2.9, 2.4 + k * 2.9, 0.04, PART.glass);
    for (const x of [-5.3, -1.8, 2, 5.3]) b.panel('back', B, x - 0.7, x + 0.7, 1 + k * 2.9, 2.4 + k * 2.9, 0.04, PART.glass);
    for (const z of [-3.4, 1]) {
      b.panel('left', L, z - 0.7, z + 0.7, 1 + k * 2.9, 2.4 + k * 2.9, 0.04, PART.glass);
      b.panel('right', R, z - 0.7, z + 0.7, 1 + k * 2.9, 2.4 + k * 2.9, 0.04, PART.glass);
    }
  }
  b.panel('front', F, 1.8, 6.4, 0, 2.3, 0.04, PART.garage, 0xeeebe4);
  return b.build();
}

/** A house on the horizon: four walls, two slopes of roof and a window a side to light up at night. */
export function distantHouseGeometry(storeys: 1 | 2): THREE.BufferGeometry {
  const b = new Builder();
  const top = storeys === 2 ? 5.9 : 3.1, ridge = top + 2.3, mid = (B + 4.2) / 2;
  b.box(L, R, 0, top, B, 4.2, PART.siding, 0xffffff, 'xXzZ');
  b.poly([[L, top, 4.2], [R, top, 4.2], [R, ridge, mid], [L, ridge, mid]], PART.shingle);
  b.poly([[R, top, B], [L, top, B], [L, ridge, mid], [R, ridge, mid]], PART.shingle);
  b.poly([[L, top, B], [L, top, 4.2], [L, ridge, mid]], PART.siding);
  b.poly([[R, top, 4.2], [R, top, B], [R, ridge, mid]], PART.siding);
  const y = storeys === 2 ? 3.9 : 1;
  b.panel('front', 4.2, -3, -1.4, y, y + 1.4, 0.04, PART.glass);
  b.panel('back', B, 1.2, 2.8, y, y + 1.4, 0.04, PART.glass);
  b.panel('left', L, 0.3, 1.7, y, y + 1.4, 0.04, PART.glass);
  b.panel('right', R, 0.3, 1.7, y, y + 1.4, 0.04, PART.glass);
  return b.build();
}
