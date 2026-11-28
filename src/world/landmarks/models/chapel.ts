/** A white clapboard chapel with a steeple and its churchyard. +Z faces the road. */
import * as THREE from 'three';
import { randomStream } from '../../../core/noise';
import type { Kit, Point } from '../kit';
import { S, painted } from '../surfaces';
import { bench, door, gableRoof, groundPad, picketFence, planting } from './parts';

const BOARDS = painted(S.sidingWhite, 1);
const ROOF = painted(S.slate, 2);
const DOOR = painted(S.redDark, 3);

/** A round-headed window on a wall facing +Z. */
function arched(kit: Kit, at: Point, width: number, height: number, lit: boolean): void {
  const [x, y, z] = at;
  const glass = lit ? S.lamplit : S.glass;
  const half = width / 2;
  kit.block(glass, [width, height, 0.05], [x, y + height / 2, z + 0.015]);
  kit.add(new THREE.CircleGeometry(half, 12, 0, Math.PI), glass, { at: [x, y + height, z + 0.042] });
  kit.add(new THREE.TorusGeometry(half + 0.04, 0.065, 4, 12, Math.PI), S.white, { at: [x, y + height, z + 0.05] });
  for (const side of [-1, 1]) kit.block(S.white, [0.11, height, 0.11], [x + side * (half + 0.04), y + height / 2, z + 0.04]);
  kit.block(S.white, [width + 0.3, 0.1, 0.2], [x, y - 0.04, z + 0.07]);
  kit.fine(() => {
    kit.block(S.white, [0.045, height + half, 0.08], [x, y + (height + half) / 2, z + 0.05]);
    for (let i = 1; i < 4; i++) kit.block(S.white, [width, 0.035, 0.08], [x, y + (i * height) / 3.4, z + 0.05]);
  });
}

function cross(kit: Kit, at: Point, size: number, surface = S.white): void {
  kit.box(surface, [size * 0.12, size, size * 0.12], at);
  kit.box(surface, [size * 0.58, size * 0.12, size * 0.12], [at[0], at[1] + size * 0.62, at[2]]);
}

function steeple(kit: Kit): void {
  kit.box(BOARDS, [2.7, 7.4, 2.7], [0, 0.35, 0]);
  kit.box(S.white, [3.0, 0.2, 3.0], [0, 6.1, 0]);
  kit.box(S.white, [3.1, 0.24, 3.1], [0, 7.7, 0]);
  // Belfry: four posts, louvres and a bell.
  for (const x of [-1, 1]) for (const z of [-1, 1]) kit.box(S.white, [0.3, 1.7, 0.3], [x, 7.9, z]);
  kit.lathe(S.brass, [[0.48, 8.15], [0.38, 8.3], [0.28, 8.7], [0.14, 8.95], [0.02, 9]], [0, 0, 0], 12);
  kit.box(S.white, [2.8, 0.26, 2.8], [0, 9.6, 0]);
  kit.add(new THREE.ConeGeometry(1.75, 4.4, 4).translate(0, 2.2, 0), ROOF, { at: [0, 9.86, 0], turn: [0, Math.PI / 4, 0] });
  cross(kit, [0, 14.15, 0], 1.25, S.brass);
  kit.group({ at: [0, 0, 1.35] }, () => {
    door(kit, [0, 0.35, 0], DOOR, 1.4, 2.35);
    arched(kit, [0, 3.7, 0], 0.7, 1.1, true);
    kit.block(ROOF, [2.2, 0.1, 0.9], [0, 3.05, 0.42], [0.3, 0, 0]);
  });
}

function nave(kit: Kit): void {
  kit.box(S.stonePale, [6.6, 0.75, 10.4], [0, -0.4, 0]);
  kit.box(BOARDS, [6.2, 4.0, 10], [0, 0.35, 0]);
  // The ridge runs towards the road.
  kit.group({ turn: [0, Math.PI / 2, 0] }, () => gableRoof(kit, ROOF, BOARDS, 10, 6.2, 4.35, 2.7, 0.5));
  for (const side of [-1, 1]) {
    kit.group({ at: [side * 3.1, 0, 0], turn: [0, (side * Math.PI) / 2, 0] }, () => {
      for (const x of [-3.1, 0, 3.1]) arched(kit, [x, 1.45, 0], 0.95, 1.75, x !== 0);
    });
  }
  kit.group({ at: [0, 0, -5], turn: [0, Math.PI, 0] }, () => arched(kit, [0, 2.1, 0], 1.5, 1.7, true));
}

function churchyard(kit: Kit): void {
  const random = randomStream(81);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 5; i++) {
      if (random() < 0.2) continue;
      const x = -11.6 + row * 2.1 + (random() - 0.5) * 0.4;
      const z = -6.5 + i * 1.75 + (random() - 0.5) * 0.5;
      const lean = (random() - 0.5) * 0.16;
      const tall = 0.55 + random() * 0.45;
      if (random() < 0.25) cross(kit, [x, -0.05, z], tall + 0.35, S.stonePale);
      else {
        kit.box(S.stonePale, [0.12, tall, 0.55], [x, -0.05, z], [0, 0, lean]);
        kit.fine(() => kit.add(new THREE.CylinderGeometry(0.275, 0.275, 0.12, 12, 1, false, 0, Math.PI), S.stonePale,
          { at: [x - Math.sin(lean) * tall, tall - 0.05, z], turn: [-Math.PI / 2, -Math.PI / 2, 0] }));
      }
    }
  }
}

export function chapel(kit: Kit): void {
  groundPad(kit, S.gravel, 3.4, 6.5, [0.4, 0, 7], 82);
  kit.group({ at: [0, 0, -2.5] }, () => {
    nave(kit);
    kit.group({ at: [0, 0, 5.6] }, () => steeple(kit));
  });
  for (let i = 0; i < 3; i++) kit.box(S.stonePale, [2.6, 0.14, 0.45], [0, 0.22 - i * 0.14, 4.75 + i * 0.42]);
  churchyard(kit);
  const posts: Point[] = [[-13.2, 0, -9], [-13.2, 0, 9], [-1.9, 0, 11], [1.9, 0, 11], [11, 0, 9], [11, 0, -9]];
  picketFence(kit, posts[0]!, posts[1]!);
  picketFence(kit, posts[1]!, posts[2]!);
  picketFence(kit, posts[3]!, posts[4]!);
  picketFence(kit, posts[4]!, posts[5]!);
  picketFence(kit, posts[5]!, posts[0]!);
  // A lychgate over the path.
  for (const x of [-1.75, 1.75]) kit.box(S.timberDark, [0.22, 2.5, 0.22], [x, 0, 11]);
  kit.group({ at: [0, 0, 11] }, () => gableRoof(kit, ROOF, S.timberDark, 3.7, 1.4, 2.45, 0.7, 0.2, S.timberDark));
  bench(kit, [6.4, 0, 4], -Math.PI / 2);
  for (const [x, z, seed] of [[-2.8, 5, 83], [3.8, 3.6, 84], [4, -6.5, 85], [-4.3, -5, 86]] as const) {
    planting(kit, [x, 0, z], 0.55, seed);
  }
}
