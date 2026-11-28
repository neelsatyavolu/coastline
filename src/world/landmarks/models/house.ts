/** Three cliff-top houses. +Z is the side with the view, towards the sea. */
import { ConeGeometry } from 'three';
import type { Kit, Point } from '../kit';
import { S, painted, type Surface } from '../surfaces';
import { car, flagpole, shed, washing } from './life';
import { bench, chimney, door, firewood, gableRoof, groundPad, picketFence, planting, railing, windowPane } from './parts';

const WALL = { cedar: painted(S.sidingCedar, 1), white: painted(S.sidingWhite, 1), plaster: painted(S.plasterWhite, 1) };
const ROOF = { slate: painted(S.slate, 2), tin: painted(S.tinGrey, 2), brown: painted(S.slateBrown, 2) };
const ACCENT = painted(S.teal, 3);
const TRIM = painted(S.sidingGrey, 3);

const coneAt = (radius: number, height: number): ConeGeometry =>
  new ConeGeometry(radius, height, 10).translate(0, height / 2, 0);

/** Runs `make` on a wall facing the given heading, `reach` metres from the centre. */
function wall(kit: Kit, yaw: number, reach: number, make: () => void): void {
  kit.group({ at: [Math.sin(yaw) * reach, 0, Math.cos(yaw) * reach], turn: [0, yaw, 0] }, make);
}

/** A raised timber deck against the view side, with stairs and furniture. */
function viewDeck(kit: Kit, width: number, from: number, depth: number, rail: Surface): void {
  const y = 0.55;
  const far = from + depth;
  kit.box(S.deck, [width, 0.14, depth], [0, y - 0.14, from + depth / 2]);
  kit.box(S.timberDark, [width + 0.06, 0.2, 0.08], [0, y - 0.32, far]);
  for (let x = -width / 2 + 0.2; x <= width / 2; x += 2.2) kit.box(S.timberDark, [0.18, y + 0.5, 0.18], [x, -0.6, far - 0.15]);
  railing(kit, [-width / 2, y, far - 0.08], [width / 2, y, far - 0.08], rail);
  railing(kit, [-width / 2, y, from], [-width / 2, y, far - 0.1], rail);
  railing(kit, [width / 2, y, from], [width / 2, y, far - 1.6], rail);
  kit.fine(() => {
    for (let i = 0; i < 3; i++) kit.box(S.deck, [0.34, 0.12, 1.4], [width / 2 + 0.2 + i * 0.32, y - 0.28 - i * 0.18, far - 0.9]);
    // Table, two chairs and a closed umbrella.
    kit.post(S.white, 0.55, 0.05, [-width / 4, y + 0.7, from + depth * 0.55], 14);
    kit.post(S.charcoal, 0.04, 2.3, [-width / 4, y, from + depth * 0.55], 6);
    kit.add(coneAt(0.16, 1.2), S.orange, { at: [-width / 4, y + 1.75, from + depth * 0.55] });
    for (const side of [-1, 1]) {
      const x = -width / 4 + side * 0.95;
      kit.box(S.teal, [0.5, 0.07, 0.5], [x, y + 0.42, from + depth * 0.55]);
      kit.box(S.teal, [0.07, 0.55, 0.5], [x + side * 0.26, y + 0.45, from + depth * 0.55], [0, 0, -side * 0.2]);
    }
    planting(kit, [width / 2 - 0.7, y, from + 0.6], 0.34, 11);
  });
}


/** A weathered cedar house with a tall window wall and a garage wing. */
function cedar(kit: Kit): void {
  kit.box(S.stoneDark, [9.4, 0.75, 7.2], [-1, -0.45, -1]);
  kit.group({ at: [-1, 0, -1] }, () => {
    kit.box(WALL.cedar, [9, 5.1, 6.8], [0, 0.3, 0]);
    gableRoof(kit, ROOF.slate, WALL.cedar, 9, 6.8, 5.4, 2.3, 0.6, S.timberDark);
    wall(kit, 0, 3.4, () => {
      for (const x of [-3, -1, 1, 3]) {
        windowPane(kit, [x, 0.62, 0], 1.72, 2.2, { frame: S.charcoal, columns: 1, rows: 1, lit: x === 1 });
        windowPane(kit, [x, 3.35, 0], 1.72, 1.55, { frame: S.charcoal, columns: 1, rows: 1, lit: x === -3 });
      }
      kit.box(S.timberDark, [9.1, 0.22, 0.14], [0, 3.02, 0.02]);
    });
    wall(kit, Math.PI, 3.4, () => {
      door(kit, [-0.4, 0.3, 0], ACCENT);
      windowPane(kit, [2.4, 1.2, 0], 1.5, 1.2, { lit: true });
      windowPane(kit, [-3, 3.5, 0], 1.2, 1.1);
      windowPane(kit, [2.4, 3.5, 0], 1.2, 1.1);
      kit.block(ROOF.slate, [3.2, 0.12, 1.5], [-0.4, 3.0, 0.7], [0.28, 0, 0]);
      kit.fine(() => { for (const x of [-1.85, 1.05]) kit.box(S.timberDark, [0.14, 2.7, 0.14], [x, 0.1, 1.3]); });
    });
    wall(kit, -Math.PI / 2, 4.5, () => {
      windowPane(kit, [-1.4, 1.25, 0], 1.1, 1.3);
      windowPane(kit, [1.4, 3.5, 0], 1.1, 1.2, { lit: true });
    });
  });
  chimney(kit, [2.1, 4.6, -2.2], 4.1);
  // Garage wing with a low tin roof.
  kit.group({ at: [6.3, 0, -2] }, () => {
    kit.box(WALL.cedar, [5.2, 2.9, 5.2], [0, -0.1, 0]);
    gableRoof(kit, ROOF.tin, WALL.cedar, 5.2, 5.2, 2.8, 1.1, 0.4, S.timberDark);
    wall(kit, Math.PI, 2.6, () => {
      kit.box(S.timberGrey, [3.5, 2.25, 0.1], [0, 0, 0]);
      kit.fine(() => { for (let i = 1; i < 5; i++) kit.box(S.charcoal, [3.5, 0.025, 0.04], [0, i * 0.45, 0.06]); });
    });
    wall(kit, 0, 2.6, () => windowPane(kit, [0, 1.1, 0], 1.8, 1.0));
  });
  viewDeck(kit, 9.8, 2.4, 3.8, S.timberDark);
  firewood(kit, [-6.1, 0, -1], Math.PI / 2);
  planting(kit, [-5.2, 0, -5], 0.7, 21, false);
  planting(kit, [3.4, 0, -5.4], 0.55, 22);
  groundPad(kit, S.gravel, 6.5, 3.6, [4, 0, -7.4], 5);
}

/** A white clapboard cottage with a covered porch, dormers and a picket fence. */
function cottage(kit: Kit): void {
  kit.box(S.stonePale, [8.6, 0.7, 6.4], [0, -0.4, -0.6]);
  kit.group({ at: [0, 0, -0.6] }, () => {
    kit.box(WALL.white, [8.2, 3.1, 6], [0, 0.3, 0]);
    gableRoof(kit, ROOF.brown, WALL.white, 8.2, 6, 3.4, 2.7, 0.5);
    wall(kit, 0, 3, () => {
      door(kit, [0, 0.55, 0], ACCENT);
      for (const x of [-2.6, 2.6]) windowPane(kit, [x, 1.25, 0], 1.35, 1.35, { shutters: ACCENT, lit: x > 0 });
    });
    wall(kit, Math.PI, 3, () => {
      door(kit, [1.6, 0.35, 0], S.red);
      for (const x of [-2.4, -0.4]) windowPane(kit, [x, 1.3, 0], 1.1, 1.2, { shutters: ACCENT });
    });
    for (const yaw of [-Math.PI / 2, Math.PI / 2]) {
      wall(kit, yaw, 4.1, () => {
        windowPane(kit, [0, 1.25, 0], 1.3, 1.3, { shutters: ACCENT });
        windowPane(kit, [0, 3.75, 0], 0.7, 0.75, { lit: yaw > 0 });
      });
    }
    // Dormers looking out to sea.
    for (const x of [-2.2, 2.2]) {
      kit.group({ at: [x, 4.1, 1.9] }, () => {
        kit.box(WALL.white, [1.4, 1.2, 1.3], [0, 0, 0]);
        windowPane(kit, [0, 0.25, 0.65], 0.75, 0.75, { lit: x < 0 });
        kit.group({ turn: [0, Math.PI / 2, 0] }, () => gableRoof(kit, ROOF.brown, WALL.white, 1.4, 1.5, 1.2, 0.55, 0.14));
      });
    }
  });
  chimney(kit, [-3.1, 3.6, -1.8], 3.5, S.stonePale);
  // Porch.
  kit.box(S.deck, [8.2, 0.14, 2.3], [0, 0.4, 3.5]);
  kit.block(ROOF.brown, [8.7, 0.1, 2.7], [0, 3.05, 3.6], [0.2, 0, 0]);
  for (const x of [-4, -1.35, 1.35, 4]) kit.box(S.white, [0.14, 2.35, 0.14], [x, 0.54, 4.5]);
  railing(kit, [-4, 0.54, 4.55], [-1.35, 0.54, 4.55], S.white, 0.85);
  railing(kit, [1.35, 0.54, 4.55], [4, 0.54, 4.55], S.white, 0.85);
  kit.fine(() => { for (let i = 0; i < 2; i++) kit.box(S.deck, [2.2, 0.16, 0.35], [0, 0.22 - i * 0.18, 4.85 + i * 0.34]); });
  bench(kit, [-2.7, 0.54, 3.2]);
  planting(kit, [-2.8, 0, 5.1], 0.5, 31);
  planting(kit, [2.8, 0, 5.1], 0.5, 32);
  const corners: Point[] = [[-8, 0, -4.5], [-8, 0, 8], [8, 0, 8], [8, 0, -4.5]];
  picketFence(kit, corners[0]!, corners[1]!);
  picketFence(kit, corners[1]!, [-1.2, 0, 8]);
  picketFence(kit, [1.2, 0, 8], corners[2]!);
  picketFence(kit, corners[2]!, corners[3]!);
  firewood(kit, [4.9, 0, -2.4], Math.PI / 2, 3);
  groundPad(kit, S.gravel, 1.1, 2.4, [0, 0, 7], 8);
  groundPad(kit, S.gravel, 5.5, 3.2, [1, 0, -7], 9);
}

/** A flat-roofed modern house: plaster, cedar and glass. */
function modern(kit: Kit): void {
  kit.box(S.concrete, [11.4, 0.65, 7], [0, -0.4, -1]);
  kit.group({ at: [0, 0, -1] }, () => {
    kit.box(WALL.plaster, [11, 3, 6.4], [0, 0.25, 0]);
    kit.box(S.concrete, [12.2, 0.26, 8.2], [0, 3.25, 0.4]);
    kit.box(TRIM, [6.2, 2.7, 5], [-2, 3.5, -0.7]);
    kit.box(S.concrete, [7.2, 0.22, 6.2], [-2, 6.2, -0.5]);
    wall(kit, 0, 3.2, () => {
      for (let i = 0; i < 5; i++) {
        windowPane(kit, [-4.2 + i * 2.1, 0.4, 0], 1.95, 2.65, { frame: S.charcoal, columns: 1, rows: 1, lit: i === 1 || i === 2 });
      }
    });
    wall(kit, 0, 1.8, () => {
      for (const x of [-3.6, -1.4]) windowPane(kit, [x, 3.75, 0], 2, 2.05, { frame: S.charcoal, columns: 1, rows: 1, lit: x < -2 });
    });
    wall(kit, Math.PI, 3.2, () => {
      kit.box(S.sidingCedar, [3.4, 3, 0.12], [0.4, 0.25, 0]);
      door(kit, [0.4, 0.25, 0.06], S.charcoal, 1.2, 2.5);
      windowPane(kit, [-3.4, 2.1, 0], 3.2, 0.7, { frame: S.charcoal, columns: 3, rows: 1 });
    });
    wall(kit, -Math.PI / 2, 5.5, () => windowPane(kit, [0, 0.4, 0], 3.4, 2.5, { frame: S.charcoal, columns: 3, rows: 1 }));
    railing(kit, [1.4, 3.5, 4.35], [5.95, 3.5, 4.35], S.galvanised);
    railing(kit, [5.95, 3.5, 4.35], [5.95, 3.5, -3.5], S.galvanised);
    kit.fine(() => {
      // Solar panels on the upper roof.
      for (let i = 0; i < 4; i++) kit.block(S.glass, [1.2, 0.05, 2.1], [-4.1 + i * 1.4, 6.75, -0.8], [-0.35, 0, 0]);
      planting(kit, [3.6, 3.5, 2.6], 0.4, 41);
    });
  });
  viewDeck(kit, 11.4, 2.2, 4, S.galvanised);
  groundPad(kit, S.gravel, 6.8, 3.4, [1.5, 0, -7.6], 12);
  planting(kit, [-4.6, 0, -5], 0.8, 42, false);
  planting(kit, [-6.2, 0, 2.2], 0.6, 43, false);
}

/** What stands around a house; each type of house comes with two sets. */
const YARDS: ReadonlyArray<(kit: Kit) => void> = [
  (kit) => {
    washing(kit, [-10.8, 0, -0.5], 1.35);
    car(kit, [7.4, 0, -8.2], -1.25, 'wagon', S.red);
  },
  (kit) => {
    shed(kit, [-10.6, 0, -4.6], 0.35, ROOF.tin, WALL.cedar);
    flagpole(kit, [10.4, 0, 4.2], S.red);
    car(kit, [3.2, 0, -8.6], 1.75, 'pickup', S.blue);
  },
];

/** Where each house type's chimney tops out, if it has one. */
export const CHIMNEYS: ReadonlyArray<Point | null> = [[2.1, 9.1, -2.2], [-3.1, 7.5, -1.8], null];

export const HOUSES: ReadonlyArray<ReadonlyArray<(kit: Kit) => void>> = [cedar, cottage, modern]
  .map((house) => YARDS.map((yard) => (kit: Kit) => {
    house(kit);
    yard(kit);
  }));
