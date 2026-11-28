/** A hill ranch: gambrel barn, shed, windpump tower, tank, paddock and truck. +Z faces the road. */
import * as THREE from 'three';
import { randomStream } from '../../../core/noise';
import type { Kit, Point } from '../kit';
import { S, painted } from '../surfaces';
import { door, gableRoof, groundPad, railFence, windowPane } from './parts';
import { wheel } from './vehicle';

const BARN = painted(S.sidingRed, 1);
const BARN_ROOF = painted(S.tinGrey, 2);

export const WINDPUMP: Point = [17.5, 0, 8];
export const WINDPUMP_HUB = 9.6;
/** The fenced paddock: x range, then z range. */
export const PADDOCK = { x0: -4, x1: 16, z0: -15, z1: 6 } as const;

/** The two-pitched profile of the barn roof, as [z, y] from one eave to the ridge. */
const GAMBREL: ReadonlyArray<readonly [number, number]> = [[4.1, 4.3], [2.75, 6.5], [0, 7.7]];

function barn(kit: Kit): void {
  kit.box(S.stoneDark, [11.4, 0.7, 8.2], [0, -0.45, 0]);
  kit.box(BARN, [11, 4.2, 7.8], [0, 0.2, 0]);
  const overX = 5.95;
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < GAMBREL.length; i++) {
      const [z0, y0] = GAMBREL[i]!;
      const [z1, y1] = GAMBREL[i + 1]!;
      const length = Math.hypot(z1 - z0, y1 - y0);
      kit.block(BARN_ROOF, [overX * 2, 0.13, length + 0.14], [0, (y0 + y1) / 2 + 0.07, (side * (z0 + z1)) / 2],
        [side * Math.atan2(y1 - y0, z0 - z1), 0, 0]);
      // White barge boards trace the gambrel on both gables.
      for (const end of [-overX, overX]) {
        kit.bar(S.white, [end, y0 + 0.06, side * z0], [end, y1 + 0.06, side * z1], 0.085, 4);
      }
    }
  }
  for (const end of [-1, 1]) {
    const x = end * 5.5;
    const ring: Point[] = [[x, 4.3, 3.9], [x, 4.3, -3.9], [x, 6.45, -2.7], [x, 6.45, 2.7]];
    const peak: Point[] = [[x, 6.45, 2.7], [x, 6.45, -2.7], [x, 7.65, 0]];
    kit.face(BARN, end > 0 ? ring : [ring[1]!, ring[0]!, ring[3]!, ring[2]!]);
    kit.face(BARN, end > 0 ? peak : [peak[1]!, peak[0]!, peak[2]!]);
  }
  // Big sliding doors with cross bracing, and the hayloft hatch.
  kit.group({ at: [0, 0, 3.9] }, () => {
    for (const x of [-1.25, 1.25]) {
      kit.box(S.redDark, [2.35, 3.2, 0.1], [x, 0.1, 0.04]);
      for (const y of [0.1, 3.22]) kit.box(S.white, [2.35, 0.14, 0.05], [x, y, 0.12]);
      for (const side of [-1, 1]) {
        kit.box(S.white, [0.14, 3.2, 0.05], [x + side * 1.1, 0.1, 0.12]);
        kit.bar(S.white, [x - side * 1.05, 0.2, 0.12], [x + side * 1.05, 3.2, 0.12], 0.055, 4);
      }
    }
    kit.fine(() => kit.box(S.charcoal, [5.6, 0.1, 0.1], [0, 3.42, 0.12]));
    for (const x of [-4.3, 4.3]) windowPane(kit, [x, 1.5, 0], 1.0, 1.1);
  });
  kit.group({ at: [5.52, 0, 0], turn: [0, Math.PI / 2, 0] }, () => {
    kit.box(S.redDark, [1.7, 1.6, 0.1], [0, 4.5, 0]);
    for (const y of [4.45, 6.1]) kit.box(S.white, [1.9, 0.12, 0.06], [0, y, 0.07]);
    kit.fine(() => {
      kit.bar(S.timberDark, [0, 6.9, 0], [0, 6.9, 0.9], 0.08, 5);
      kit.box(S.hay, [1.1, 0.35, 0.3], [0, 4.55, 0.18]);
    });
    door(kit, [-2.4, 0.2, 0], S.redDark, 1.1, 2.1);
  });
  // Cupola and weathervane.
  kit.box(S.white, [1.3, 1.1, 1.3], [0, 7.6, 0]);
  kit.add(new THREE.ConeGeometry(1.15, 0.85, 4).translate(0, 0.42, 0), BARN_ROOF, { at: [0, 8.7, 0], turn: [0, Math.PI / 4, 0] });
  kit.fine(() => {
    for (const z of [-0.66, 0.66]) kit.box(S.charcoal, [0.8, 0.65, 0.03], [0, 7.85, z]);
    kit.bar(S.charcoal, [0, 9.5, 0], [0, 10.4, 0], 0.025, 5);
    kit.bar(S.charcoal, [-0.55, 10.15, 0], [0.55, 10.15, 0], 0.02, 4);
    kit.face(S.charcoal, [[-0.55, 10.35, 0], [-0.55, 9.95, 0], [-0.2, 10.15, 0]], true);
  });
}

function windpumpTower(kit: Kit): void {
  const top = WINDPUMP_HUB - 0.4;
  const spread = (y: number): number => 1.55 - (y / top) * 1.25;
  const corner = (i: number, y: number): Point => {
    const r = spread(y);
    return [(i === 0 || i === 3 ? -r : r), y, i < 2 ? -r : r];
  };
  for (let i = 0; i < 4; i++) kit.bar(S.galvanised, corner(i, -0.2), corner(i, top), 0.065, 5, 0.045);
  const levels = [0.5, 2.8, 5, 7, top];
  for (let l = 0; l + 1 < levels.length; l++) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      kit.bar(S.galvanised, corner(i, levels[l + 1]!), corner(j, levels[l + 1]!), 0.028, 4);
      kit.fine(() => {
        kit.bar(S.galvanised, corner(i, levels[l]!), corner(j, levels[l + 1]!), 0.018, 3);
        kit.bar(S.galvanised, corner(j, levels[l]!), corner(i, levels[l + 1]!), 0.018, 3);
      });
    }
  }
  kit.box(S.timberGrey, [1.4, 0.07, 1.4], [0, top - 0.6, 0]);
  kit.box(S.charcoal, [0.4, 0.4, 0.55], [0, top + 0.1, 0]);
  // Tail vane, held behind the wheel.
  kit.bar(S.galvanised, [0, top + 0.35, -0.2], [0, top + 0.35, -2.6], 0.05, 5);
  kit.face(S.tinRed, [[0, top + 1.0, -2.1], [0, top - 0.25, -2.1], [0, top - 0.4, -3.5], [0, top + 1.15, -3.5]], true);
  kit.bar(S.galvanised, [0, 0, 0], [0, top, 0], 0.04, 5);
}

function waterTank(kit: Kit): void {
  kit.lathe(S.tinRust, [[1.85, 0], [1.85, 2.5], [1.9, 2.55], [1.7, 2.62], [0.1, 3.05]], [0, 0, 0], 22);
  kit.fine(() => {
    for (const y of [0.35, 1.3, 2.3]) kit.add(new THREE.TorusGeometry(1.87, 0.035, 4, 22), S.charcoal, { at: [0, y, 0], turn: [Math.PI / 2, 0, 0] });
    kit.bar(S.galvanised, [-2.1, 0, 0], [-1.9, 2.7, 0], 0.03, 5);
    kit.bar(S.galvanised, [-2.1, 0, 0.45], [-1.9, 2.7, 0.45], 0.03, 5);
    for (let i = 1; i < 8; i++) kit.bar(S.galvanised, [-2.1 + i * 0.028, i * 0.33, 0], [-2.1 + i * 0.028, i * 0.33, 0.45], 0.015, 4);
  });
}

function truck(kit: Kit): void {
  const paint = painted(S.teal, 3);
  kit.box(S.charcoal, [1.7, 0.2, 4.6], [0, 0.45, 0]);
  kit.box(paint, [1.82, 0.62, 1.35], [0, 0.62, 1.65]);
  kit.box(paint, [1.82, 0.62, 1.3], [0, 0.62, 0.3]);
  kit.block(S.glass, [1.66, 0.62, 1.12], [0, 1.52, 0.32]);
  for (const x of [-0.85, 0.85]) for (const z of [-0.22, 0.86]) kit.box(paint, [0.09, 0.66, 0.09], [x, 1.22, z]);
  kit.box(paint, [1.82, 0.1, 1.2], [0, 1.85, 0.32]);
  kit.box(S.timberDark, [1.7, 0.06, 1.9], [0, 0.68, -1.4]);
  for (const x of [-0.89, 0.89]) kit.box(paint, [0.09, 0.55, 1.95], [x, 0.68, -1.4]);
  kit.box(paint, [1.82, 0.55, 0.09], [0, 0.68, -2.35]);
  for (const x of [-0.92, 0.92]) for (const z of [-1.55, 1.55]) wheel(kit, [x, 0.42, z], 0.42);
  kit.box(S.chrome, [1.9, 0.18, 0.14], [0, 0.5, 2.38]);
  kit.fine(() => {
    for (const x of [-0.65, 0.65]) kit.ball(S.chrome, [0.12, 0.12, 0.07], [x, 0.98, 2.34]);
    kit.box(S.charcoal, [0.8, 0.32, 0.05], [0, 0.8, 2.33]);
  });
}

function bale(kit: Kit, at: Point, yaw: number): void {
  kit.add(new THREE.CylinderGeometry(0.72, 0.72, 1.25, 14), S.hay, { at: [at[0], at[1] + 0.68, at[2]], turn: [0, yaw, Math.PI / 2] });
}

export function ranch(kit: Kit): void {
  groundPad(kit, S.dirt, 11, 8, [-12, 0, 1], 71);
  groundPad(kit, S.dirt, 4.5, 3.5, [13.5, 0, 3.5], 72);
  kit.group({ at: [-13, 0, -7], turn: [0, 0.1, 0] }, () => barn(kit));
  kit.group({ at: [-17.5, 0, 6], turn: [0, Math.PI / 2 + 0.1, 0] }, () => {
    kit.box(S.timberGrey, [5.4, 2.5, 3.8], [0, -0.1, 0]);
    gableRoof(kit, S.tinRust, S.timberGrey, 5.4, 3.8, 2.4, 1.1, 0.45, S.timberDark);
    kit.group({ at: [0, 0, 1.9] }, () => {
      door(kit, [-1.2, -0.1, 0], S.timberDark, 1.1, 2.0);
      windowPane(kit, [1.2, 1.0, 0], 0.9, 0.8, { lit: true });
    });
  });
  kit.group({ at: WINDPUMP }, () => windpumpTower(kit));
  kit.group({ at: [14.5, 0, 12] }, () => waterTank(kit));
  const { x0, x1, z0, z1 } = PADDOCK;
  railFence(kit, [x0, 0, z0], [x1, 0, z0]);
  railFence(kit, [x1, 0, z0], [x1, 0, z1]);
  railFence(kit, [x1, 0, z1], [x0 + 3.2, 0, z1]);
  railFence(kit, [x0, 0, z1], [x0, 0, z0]);
  // The gate stands ajar.
  railFence(kit, [x0 + 0.1, 0, z1 + 0.2], [x0 + 2.6, 0, z1 + 1.8], S.timber, 4);
  // Front fence and a ranch gateway towards the road.
  railFence(kit, [-22, 0, 12.5], [-11, 0, 17]);
  railFence(kit, [-5, 0, 18], [12, 0, 16.5]);
  for (const x of [-10.4, -5.6]) kit.post(S.timberDark, 0.19, 4.2, [x, -0.2, 17.5], 8, 0.15);
  kit.bar(S.timberDark, [-10.9, 3.75, 17.5], [-5.1, 3.75, 17.5], 0.14, 7);
  kit.box(S.timber, [2.4, 0.6, 0.07], [-8, 2.95, 17.5]);
  // Trough, hay and a pickup.
  kit.group({ at: [12.5, 0, 3.6] }, () => {
    kit.box(S.tinGrey, [2.4, 0.5, 0.85], [0, 0.05, 0]);
    kit.box(S.water, [2.24, 0.02, 0.7], [0, 0.545, 0]);
  });
  const random = randomStream(73);
  for (let i = 0; i < 4; i++) bale(kit, [-5.9 + (random() - 0.5), 0, -9 + i * 1.5], Math.PI / 2 + (random() - 0.5) * 0.5);
  bale(kit, [-6, 1.2, -8.2], Math.PI / 2);
  bale(kit, [7, 0, 11.5], 0.7);
  kit.group({ at: [-6.5, 0, 6.5], turn: [0, 0.9, 0] }, () => truck(kit));
  // Stacked posts and a few barrels.
  kit.fine(() => {
    for (let i = 0; i < 5; i++) kit.post(i % 2 ? S.tinRust : S.blue, 0.33, 0.95, [-7.2 + (i % 3) * 0.72, 0, -2.2 + Math.floor(i / 3) * 0.7], 10);
  });
}
