/** The vista point and the campsite. +Z faces the road. */
import * as THREE from 'three';
import { randomStream } from '../../../core/noise';
import type { Kit, Point } from '../kit';
import { S, type Surface } from '../surfaces';
import { ashlar, bench, boulder, firewood, groundPad, picnicTable, planting, railFence, railing } from './parts';
import { car, flagpole, person, washing } from './life';
import { wheel } from './vehicle';

/** A mortared stone parapet along a polyline, with a capstone and piers. */
function parapet(kit: Kit, points: readonly Point[]): void {
  const random = randomStream(97);
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
    const mid: Point = [(a[0] + b[0]) / 2, -0.35, (a[2] + b[2]) / 2];
    kit.box(S.stone, [length, 1.05, 0.46], mid, [0, yaw, 0]);
    // Coping stones of uneven length and height along the top.
    kit.group({ at: [mid[0], 0, mid[2]], turn: [0, yaw, 0] }, () => {
      let x = -length / 2;
      while (x < length / 2 - 0.05) {
        let w = 0.42 + random() * 0.5;
        if (length / 2 - x - w < 0.3) w = length / 2 - x;
        const h = 0.12 + random() * 0.09;
        ashlar(kit, S.stonePale, [w - 0.025, h, 0.56 + random() * 0.1], [x + w / 2, 0.69 + h / 2, (random() - 0.5) * 0.05], random,
          [0, (random() - 0.5) * 0.07, 0]);
        x += w;
      }
    });
  }
  for (const p of points) {
    kit.box(S.stoneDark, [0.66, 1.4, 0.66], [p[0], -0.35, p[2]]);
    for (let course = 0; course < 4; course++) {
      ashlar(kit, S.stone, [0.72, 0.27, 0.72], [p[0], 0.13 + course * 0.28, p[2]], random, [0, (random() - 0.5) * 0.14, 0], 0.06);
    }
    ashlar(kit, S.stonePale, [0.88, 0.17, 0.88], [p[0], 1.26, p[2]], random, [0, (random() - 0.5) * 0.2, 0]);
  }
}

function bin(kit: Kit, at: Point, colour: Surface): void {
  kit.post(colour, 0.25, 0.82, at, 12, 0.28);
  kit.post(S.charcoal, 0.3, 0.09, [at[0], at[1] + 0.82, at[2]], 12, 0.17);
}

/** Who has stopped at an overlook, and in what. Each arrangement is its own model. */
export const VISITORS: ReadonlyArray<(kit: Kit) => void> = [
  (kit) => {
    car(kit, [-2.9, 0, 4.6], Math.PI + 0.08, 'wagon', S.red);
    car(kit, [0.4, 0, 4.8], Math.PI - 0.05, 'pickup', S.cream);
    person(kit, [-2.6, 0, -6.7], Math.PI + 0.2, 0, 'point');
    person(kit, [-1.8, 0, -6.6], Math.PI - 0.25, 1);
    person(kit, [1.15, 0, -5.85], Math.PI, 4);
    person(kit, [-5.35, 0.02, 0.74], 0.3, 2, 'sit');
  },
  (kit) => {
    car(kit, [2.6, 0, 4.7], Math.PI + 0.12, 'wagon', S.blue);
    person(kit, [3.5, 0, -6.4], Math.PI - 0.5, 3);
    person(kit, [-4.55, 0.03, -4.55], 0.55 + Math.PI, 0, 'sit');
    person(kit, [4.2, 0, 2.9], 2.4, 2);
    person(kit, [-0.95, 0, -5.85], Math.PI, 5);
  },
  (kit) => {
    car(kit, [-1.4, 0, 4.9], Math.PI / 2 + 0.06, 'pickup', S.green);
    flagpole(kit, [-8.4, 0, 1.4], S.red);
    person(kit, [0.4, 0, -6.8], Math.PI, 1, 'point');
    person(kit, [6.6, 0, 0.7], 2.3, 4);
  },
];

export function vista(kit: Kit): void {
  groundPad(kit, S.gravel, 10, 8.2, [0, 0, 0.5], 91);
  parapet(kit, [[-9.2, 0, -2.4], [-6.2, 0, -6], [-2.1, 0, -7.6], [2.1, 0, -7.6], [6.2, 0, -6], [9.2, 0, -2.4]]);
  for (const [x, z, yaw] of [[-4.6, -4.6, 0.55], [4.6, -4.6, -0.55]] as const) bench(kit, [x, 0, z], yaw + Math.PI);
  picnicTable(kit, [-5.2, 0, 1.4], 0.3);
  picnicTable(kit, [5.6, 0, 2.2], -0.5);
  // Coin-operated telescopes at the point.
  for (const x of [-0.95, 1.15]) {
    kit.post(S.charcoal, 0.22, 0.12, [x, 0, -6.4], 10);
    kit.post(S.galvanised, 0.07, 1.15, [x, 0.1, -6.4], 8);
    kit.block(S.blue, [0.42, 0.36, 0.52], [x, 1.42, -6.4], [0.08, 0, 0]);
    kit.fine(() => {
      for (const side of [-0.1, 0.1]) {
        kit.bar(S.charcoal, [x + side, 1.46, -6.55], [x + side, 1.5, -6.9], 0.075, 10, 0.09);
        kit.bar(S.rubber, [x + side, 1.44, -6.2], [x + side, 1.43, -6.02], 0.05, 8);
      }
    });
  }
  // The interpretive board under its little roof.
  kit.group({ at: [7.6, 0, -0.4], turn: [0, -0.75, 0] }, () => {
    for (const x of [-0.85, 0.85]) kit.box(S.timberDark, [0.14, 2.35, 0.14], [x, 0, 0]);
    kit.box(S.timber, [1.9, 1.05, 0.08], [0, 0.95, 0]);
    kit.box(S.cream, [1.62, 0.82, 0.02], [0, 1.07, 0.05]);
    for (const side of [-1, 1]) kit.block(S.slateBrown, [2.3, 0.07, 0.42], [0, 2.43, side * 0.17], [side * 0.45, 0, 0]);
    kit.fine(() => {
      kit.box(S.teal, [0.6, 0.45, 0.012], [-0.42, 1.32, 0.065]);
      for (let i = 0; i < 6; i++) kit.box(S.charcoal, [0.62, 0.022, 0.012], [0.4, 1.72 - i * 0.09, 0.065]);
    });
  });
  bin(kit, [-8, 0, 3.4], S.green);
  bin(kit, [-7.2, 0, 3.9], S.blue);
  railFence(kit, [-9.6, 0, -1.8], [-9.8, 0, 5], S.timber, 2);
  railFence(kit, [9.6, 0, -1.8], [9.8, 0, 5], S.timber, 2);
  // Boulders mark the parking edge.
  const random = randomStream(92);
  for (let i = 0; i < 9; i++) {
    const r = 0.28 + random() * 0.25;
    boulder(kit, [-8 + i * 2 + random() * 0.4, r * 0.35, 7.7 + random() * 0.4], r, 200 + i);
  }
  planting(kit, [-8.4, 0, -0.4], 0.5, 93);
  planting(kit, [8.6, 0, 3.8], 0.5, 94, false);
}

function domeTent(kit: Kit, at: Point, yaw: number, colour: Surface, size: number): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    const dome = new THREE.SphereGeometry(size, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(1, 0.72, 1.18);
    kit.add(dome, colour);
    kit.add(new THREE.CircleGeometry(size * 0.55, 10, 0, Math.PI), S.charcoal, { at: [0, 0.03, size * 1.16], turn: [-0.5, 0, 0] });
    kit.fine(() => {
      for (const a of [Math.PI / 4, -Math.PI / 4]) {
        kit.add(new THREE.TorusGeometry(size * 1.04, 0.022, 3, 20, Math.PI), S.charcoal, { turn: [0, a, 0] });
      }
      for (const x of [-1, 1]) for (const z of [-1, 1]) kit.bar(S.cream, [x * size * 0.55, size * 0.5, z * size * 0.6], [x * size * 1.35, 0, z * size * 1.45], 0.008, 3);
    });
  });
}

function ridgeTent(kit: Kit, at: Point, yaw: number, colour: Surface): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    const w = 1.15, h = 1.45, d = 1.5;
    kit.face(colour, [[-w, 0, d], [0, h, d], [0, h, -d], [-w, 0, -d]], true);
    kit.face(colour, [[0, h, d], [w, 0, d], [w, 0, -d], [0, h, -d]], true);
    kit.face(colour, [[w, 0, -d], [-w, 0, -d], [0, h, -d]], true);
    for (const x of [-1, 1]) kit.face(S.khaki, [[x * w, 0, d + 0.02], [0, h, d + 0.02], [x * 0.55, 0, d + 0.5]], true);
    kit.fine(() => kit.bar(S.galvanised, [0, h, d + 0.05], [0, 0, d + 1.3], 0.01, 3));
  });
}

/** A rounded vintage camper van with an awning. */
function camper(kit: Kit): void {
  const body = (surface: Surface, y: number, height: number, length: number, inset: number): void => {
    kit.box(surface, [2.0 - inset, height, length], [0, y, 0]);
    for (const end of [-1, 1]) {
      kit.add(new THREE.CylinderGeometry(height / 2, height / 2, 2.0 - inset, 14, 1, false, 0, Math.PI), surface,
        { at: [0, y + height / 2, (end * length) / 2], turn: [(end * Math.PI) / 2 - Math.PI / 2, 0, Math.PI / 2] });
    }
  };
  body(S.teal, 0.5, 0.82, 3.6, 0);
  body(S.cream, 1.32, 1.0, 3.5, 0.06);
  for (const x of [-1, 1]) {
    for (const z of [-1.05, 0.15, 1.3]) kit.block(S.glass, [0.04, 0.5, 0.95], [x * 0.975, 1.8, z]);
    for (const z of [-1.4, 1.4]) wheel(kit, [x * 0.94, 0.38, z], 0.38);
  }
  kit.block(S.glass, [1.7, 0.5, 0.05], [0, 1.82, 2.22]);
  kit.box(S.chrome, [2.08, 0.15, 0.12], [0, 0.55, 2.34]);
  kit.fine(() => {
    for (const x of [-0.68, 0.68]) kit.ball(S.chrome, [0.13, 0.13, 0.07], [x, 1.05, 2.34]);
    kit.box(S.cream, [1.5, 0.12, 2.6], [0, 2.36, -0.2]);
    for (const z of [-1.5, 1.1]) kit.bar(S.galvanised, [-0.8, 2.52, z], [0.8, 2.52, z], 0.025, 5);
  });
  kit.face(S.orange, [[1.0, 2.25, 1.3], [1.0, 2.25, -1.3], [2.9, 1.95, -1.3], [2.9, 1.95, 1.3]], true);
  for (const z of [-1.25, 1.25]) kit.bar(S.galvanised, [2.85, 0, z], [2.85, 1.96, z], 0.025, 5);
}

function campChair(kit: Kit, at: Point, yaw: number, colour: Surface): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    kit.box(colour, [0.52, 0.05, 0.46], [0, 0.42, 0]);
    kit.block(colour, [0.52, 0.55, 0.05], [0, 0.75, -0.27], [-0.25, 0, 0]);
    kit.fine(() => {
      for (const x of [-0.27, 0.27]) {
        kit.bar(S.charcoal, [x, 0, -0.28], [x, 0.45, 0.24], 0.018, 4);
        kit.bar(S.charcoal, [x, 0, 0.28], [x, 0.98, -0.36], 0.018, 4);
        kit.bar(S.charcoal, [x, 0.64, -0.28], [x, 0.62, 0.24], 0.022, 4);
      }
    });
  });
}

export const FIRE: Point = [0.8, 0, 1.4];

/** The campers: where they are tonight differs from site to site. */
export const CAMPERS: ReadonlyArray<(kit: Kit) => void> = [
  (kit) => {
    person(kit, [FIRE[0] - 1.6, 0, FIRE[2] + 0.2], Math.PI / 2, 0, 'sit');
    person(kit, [FIRE[0] + 0.3, 0, FIRE[2] - 1.65], 0, 3, 'sit');
    person(kit, [-4.2, 0, -0.2], 1.1, 4);
    washing(kit, [-8.2, 0, 0.2], 1.4);
  },
  (kit) => {
    person(kit, [FIRE[0] + 1.5, 0, FIRE[2] + 0.9], -2.1, 1, 'sit');
    person(kit, [-0.9, 0, 2.6], 2.2, 2);
    person(kit, [5.6, 0, 2.4], -1.2, 5, 'point');
    car(kit, [6.6, 0, -4.4], -0.7, 'pickup', S.khaki);
  },
];

export function campsite(kit: Kit): void {
  groundPad(kit, S.dirt, 9.5, 7.5, [0, 0, 0], 95);
  domeTent(kit, [-6, 0, -2.6], 0.7, S.tentOrange, 1.5);
  domeTent(kit, [-2.2, 0, -5.8], 0.15, S.tentBlue, 1.25);
  ridgeTent(kit, [3.4, 0, -5], -0.35, S.tentOchre);
  kit.group({ at: [7.4, 0, 0.4], turn: [0, -0.35, 0] }, () => camper(kit));
  const [fx, , fz] = FIRE;
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    boulder(kit, [fx + Math.cos(a) * 0.65, 0.09, fz + Math.sin(a) * 0.65], 0.15, 300 + i);
  }
  kit.post(S.ember, 0.4, 0.06, [fx, 0.06, fz], 9);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    kit.bar(S.timberDark, [fx + Math.cos(a) * 0.52, 0.12, fz + Math.sin(a) * 0.52], [fx - Math.cos(a) * 0.08, 0.5, fz - Math.sin(a) * 0.08], 0.065, 6);
  }
  campChair(kit, [fx - 1.6, 0, fz + 0.2], Math.PI / 2, S.green);
  campChair(kit, [fx + 0.3, 0, fz - 1.65], 0, S.red);
  campChair(kit, [fx + 1.5, 0, fz + 0.9], -2.1, S.blue);
  for (const [a, b] of [[[-2.2, 0.28, 3.4], [0.2, 0.28, 3.9]], [[2.4, 0.28, 3.2], [3.4, 0.28, 1.9]]] as const) {
    kit.bar(S.timber, a, b, 0.28, 9);
  }
  picnicTable(kit, [-5.4, 0, 3], 1.2);
  firewood(kit, [-3, 0, -1.2], 0.9, 3);
  // Lantern on a post and an upturned canoe.
  kit.box(S.timberDark, [0.1, 1.8, 0.1], [-4, 0, 0.8]);
  kit.box(S.lamplit, [0.16, 0.24, 0.16], [-4, 1.8, 0.8]);
  kit.ball(S.red, [2.0, 0.34, 0.46], [5.6, 0.42, 5], [0, 0.3, 0], 2);
  for (const x of [4.6, 6.6]) kit.box(S.timberDark, [0.14, 0.35, 0.8], [x, 0, 5 - (x - 5.6) * 0.31], [0, 0.3, 0]);
  railing(kit, [-9, 0, 6], [-5.5, 0, 7.2], S.timber, 0.7);
  planting(kit, [-8, 0, -5], 0.6, 96, false);
  planting(kit, [6.4, 0, -6], 0.55, 97, false);
}
