/** The light station: tower, keeper's house and fog signal. +Z faces the road. */
import * as THREE from 'three';
import type { Kit, Point } from '../kit';
import { S, painted } from '../surfaces';
import { bench, chimney, door, gableRoof, groundPad, picketFence, planting, windowPane } from './parts';

export const TOWER: Point = [1.5, 0, -4];
/** Height of the lamp above the site. */
export const LAMP_HEIGHT = 17.15;

const LIME = painted(S.plasterWhite, 1);
const BAND = painted(S.red, 2);
const TILES = painted(S.tileRed, 2);
const CAP = painted(S.redDark, 3);

const ring = (kit: Kit, radius: number, y: number, tube: number, surface = S.black, sides = 24): void => {
  kit.add(new THREE.TorusGeometry(radius, tube, 5, sides), surface, { at: [0, y, 0], turn: [Math.PI / 2, 0, 0] });
};

function tower(kit: Kit): void {
  // Stone plinth, then a whitewashed taper with a single red band.
  kit.lathe(S.stone, [[3.35, -1], [3.35, 0.75], [3.05, 1.05], [2.8, 1.1]], [0, 0, 0], 24);
  const radius = (y: number): number => 2.75 - (y - 1.05) * 0.072;
  const drum = (surface: typeof S.white, a: number, b: number): void =>
    kit.lathe(surface, [[radius(a), a], [radius(b), b]], [0, 0, 0], 28);
  drum(LIME, 1.05, 6.6);
  drum(BAND, 6.6, 8.5);
  drum(LIME, 8.5, 14.3);
  ring(kit, radius(6.6) + 0.02, 6.6, 0.05, S.redDark);
  ring(kit, radius(8.5) + 0.02, 8.5, 0.05, S.redDark);
  kit.lathe(S.white, [[radius(13.6), 13.6], [1.9, 13.95], [2.05, 14.15], [2.7, 14.4], [2.7, 14.62], [1.4, 14.66]], [0, 0, 0], 28);
  // Gallery railing.
  ring(kit, 2.55, 15.72, 0.045);
  kit.fine(() => {
    ring(kit, 2.55, 15.15, 0.025);
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      kit.box(S.black, [0.05, 1.1, 0.05], [Math.cos(a) * 2.55, 14.62, Math.sin(a) * 2.55]);
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      kit.block(S.white, [0.22, 0.5, 0.55], [Math.cos(a) * 2.1, 14.02, Math.sin(a) * 2.1], [0, -a + Math.PI / 2, 0]);
    }
  });
  // Lantern room: sill, glazing bars, the lens, and a copper-red cupola.
  kit.lathe(S.charcoal, [[1.55, 14.62], [1.55, 15.95], [1.42, 16.0]], [0, 0, 0], 16);
  kit.ball(S.lantern, [0.55, 0.8, 0.55], [0, LAMP_HEIGHT, 0], undefined, 2);
  kit.lathe(S.brass, [[0.35, 16], [0.62, 16.3], [0.38, 16.35]], [0, 0, 0], 10);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    kit.box(S.black, [0.07, 2.4, 0.07], [Math.cos(a) * 1.42, 15.95, Math.sin(a) * 1.42]);
  }
  ring(kit, 1.42, 17.15, 0.03);
  ring(kit, 1.44, 18.33, 0.08);
  kit.lathe(CAP, [[1.78, 18.3], [1.7, 18.45], [1.15, 19.15], [0.5, 19.55], [0.22, 19.65], [0.2, 19.95], [0.36, 20.1], [0.2, 20.35], [0.02, 20.4]], [0, 0, 0], 16);
  kit.fine(() => kit.bar(S.charcoal, [0, 20.35, 0], [0, 21.5, 0], 0.025, 5));
  // Windows spiral up the stair.
  for (const [y, yaw] of [[3.1, 0.35], [5.4, 1.7], [10.1, -0.6], [12.3, 0.9]] as const) {
    const r = radius(y + 0.5) - 0.02;
    kit.group({ at: [Math.sin(yaw) * r, 0, Math.cos(yaw) * r], turn: [0, yaw, 0] }, () => {
      windowPane(kit, [0, y, 0], 0.55, 0.9, { frame: S.charcoal, columns: 1 });
    });
  }
  kit.group({ at: [0, 0, 2.62] }, () => door(kit, [0, 1.05, 0], S.redDark, 1.1, 2.1));
  kit.fine(() => { for (let i = 0; i < 4; i++) kit.box(S.stone, [1.9, 0.27, 0.4], [0, 0.81 - i * 0.27, 3.1 + i * 0.38]); });
}

function keeperHouse(kit: Kit): void {
  kit.box(S.stoneDark, [7.8, 0.7, 5.8], [0, -0.45, 0]);
  kit.box(LIME, [7.4, 3.2, 5.4], [0, 0.25, 0]);
  gableRoof(kit, TILES, LIME, 7.4, 5.4, 3.45, 2.1, 0.45);
  for (const x of [-2.3, 2.3]) kit.group({ at: [0, 0, 2.7] }, () => windowPane(kit, [x, 1.2, 0], 1.15, 1.45, { lit: x < 0, shutters: S.green }));
  kit.group({ at: [0, 0, 2.7] }, () => door(kit, [0, 0.25, 0], S.green));
  kit.group({ at: [0, 0, -2.7], turn: [0, Math.PI, 0] }, () => {
    for (const x of [-2.3, 0, 2.3]) windowPane(kit, [x, 1.2, 0], 1.0, 1.3, { shutters: S.green });
  });
  for (const side of [-1, 1]) {
    kit.group({ at: [side * 3.7, 0, 0], turn: [0, (side * Math.PI) / 2, 0] }, () => windowPane(kit, [0, 1.2, 0], 1.2, 1.35, { lit: side > 0 }));
  }
  chimney(kit, [-2.4, 4.2, -0.9], 2.1, S.stoneDark);
}

export function lighthouse(kit: Kit): void {
  groundPad(kit, S.gravel, 12.5, 9, [-1, 0, 0], 61);
  kit.group({ at: TOWER }, () => tower(kit));
  kit.group({ at: [-8.4, 0, 0.5], turn: [0, 0.18, 0] }, () => keeperHouse(kit));
  // Fog signal house with its horn aimed to sea, and an oil store.
  kit.group({ at: [9.4, 0, -4.5] }, () => {
    kit.box(LIME, [3.6, 2.5, 3.4], [0, -0.1, 0]);
    gableRoof(kit, TILES, LIME, 3.6, 3.4, 2.4, 1.15, 0.3);
    kit.fine(() => {
      for (const x of [-0.8, 0.8]) {
        kit.bar(S.charcoal, [x, 1.6, -1.7], [x, 1.6, -2.4], 0.12, 10);
        kit.bar(S.redDark, [x, 1.6, -2.4], [x, 1.6, -3.0], 0.14, 12, 0.46);
      }
    });
    kit.group({ at: [0, 0, 1.7] }, () => door(kit, [0, -0.1, 0], S.red, 0.95, 2.0));
  });
  // Flag pole and a weathered fence along the edges.
  kit.bar(S.white, [6.4, 0, 4.2], [6.4, 8.5, 4.2], 0.08, 8, 0.04);
  kit.face(S.red, [[6.45, 8.3, 4.2], [6.45, 7.4, 4.2], [8.0, 7.55, 4.7], [8.0, 8.15, 4.7]], true);
  picketFence(kit, [-13, 0, 8.4], [-1.4, 0, 9.4]);
  picketFence(kit, [1.4, 0, 9.4], [11.5, 0, 7.8]);
  picketFence(kit, [11.5, 0, 7.8], [13.4, 0, -2]);
  picketFence(kit, [-13, 0, 8.4], [-14, 0, -3.5]);
  bench(kit, [6, 0, -8.6], Math.PI);
  planting(kit, [-4.4, 0, 3.8], 0.55, 62);
  planting(kit, [-11.8, 0, 3.8], 0.5, 63);
  planting(kit, [4.6, 0, -1.2], 0.45, 64, false);
}
