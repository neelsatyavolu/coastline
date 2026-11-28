/** Small repeated objects: wall segments, mailboxes, road studs and loose stones. */
import * as THREE from 'three';
import { randomStream } from '../../../core/noise';
import { createKit } from '../kit';
import { ashlar } from '../models/parts';
import { S } from '../surfaces';
import { FENCE_LENGTH } from './pasture';
import { WALL_LENGTH } from './schedule';


/** Individually laid stones with rounded capstones, on a dark mortar core. */
export function wallSegment(seed: number): THREE.BufferGeometry {
  const kit = createKit();
  const random = randomStream(seed);
  const length = WALL_LENGTH + 0.06;
  kit.box(S.stoneDark, [0.34, 1.65, length], [0, -0.95, 0]);
  for (let course = 0; course < 3; course++) {
    const y = -0.08 + course * 0.25;
    let z = -length / 2;
    while (z < length / 2 - 0.08) {
      const w = Math.min(0.3 + random() * 0.34, length / 2 - z);
      // Mostly one stone, with the odd darker or paler block, so runs don't chequer.
      const pick = random();
      const tone = pick < 0.1 ? S.stonePale : pick < 0.24 ? S.stoneDark : S.stone;
      const bulge = 0.39 + random() * 0.13;
      const tall = 0.2 + random() * 0.075;
      ashlar(kit, tone, [bulge, tall, w - 0.02], [(random() - 0.5) * 0.06, y + 0.115, z + w / 2], random,
        [(random() - 0.5) * 0.1, (random() - 0.5) * 0.08, 0], 0.055);
      z += w;
    }
  }
  // Capstones of uneven length, none quite square to its neighbour.
  let z = -length / 2;
  while (z < length / 2 - 0.05) {
    let w = 0.5 + random() * 0.65;
    if (length / 2 - z - w < 0.3) w = length / 2 - z;
    const h = 0.1 + random() * 0.1;
    ashlar(kit, S.stonePale, [0.5 + random() * 0.1, h, w - 0.025], [(random() - 0.5) * 0.04, 0.67 + h / 2, z + w / 2], random,
      [(random() - 0.5) * 0.05, (random() - 0.5) * 0.09, 0], 0.04);
    z += w;
  }
  return kit.build();
}

/** A rural mailbox on a timber post, its door facing local +Z. */
export function mailbox(): THREE.BufferGeometry {
  const kit = createKit();
  kit.box(S.timber, [0.12, 1.45, 0.12], [0, -0.35, 0]);
  kit.box(S.timber, [0.1, 0.09, 0.52], [0, 1.05, 0.06]);
  kit.box(S.galvanised, [0.26, 0.16, 0.5], [0, 1.14, 0.08]);
  kit.add(new THREE.CylinderGeometry(0.13, 0.13, 0.5, 10, 1, false, Math.PI / 2, Math.PI), S.galvanised,
    { at: [0, 1.3, 0.08], turn: [-Math.PI / 2, 0, 0] });
  kit.box(S.charcoal, [0.2, 0.22, 0.015], [0, 1.16, 0.335]);
  kit.box(S.red, [0.02, 0.24, 0.035], [0.145, 1.26, -0.06]);
  kit.box(S.red, [0.02, 0.09, 0.13], [0.145, 1.42, -0.01]);
  return kit.build();
}

/** A raised reflective stud: a low wedge, lens faces up and down the road. */
export function stud(): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(0.045, 0.085, 0.028, 4, 1);
  geometry.rotateY(Math.PI / 4);
  geometry.translate(0, 0.012, 0);
  return geometry;
}

/** Split posts carrying three strands of wire; it runs along local -Z, down the road. */
export function fenceStretch(): THREE.BufferGeometry {
  const kit = createKit();
  kit.post(S.timberGrey, 0.075, 1.45, [0, -0.35, 0], 6, 0.055);
  kit.post(S.timberGrey, 0.04, 1.2, [0, -0.3, -FENCE_LENGTH / 2], 5, 0.035);
  for (const y of [0.42, 0.7, 0.98]) kit.box(S.galvanised, [0.012, 0.012, FENCE_LENGTH], [0.06, y, -FENCE_LENGTH / 2]);
  return kit.build();
}

/** A roadside emergency telephone: a yellow cabinet under a small blue plate. */
export function callBox(): THREE.BufferGeometry {
  const kit = createKit();
  kit.box(S.galvanised, [0.09, 1.9, 0.09], [0, -0.4, 0]);
  kit.box(S.mustard, [0.34, 0.46, 0.22], [0, 0.85, 0.12]);
  kit.box(S.charcoal, [0.22, 0.16, 0.012], [0, 1.06, 0.235]);
  kit.box(S.blue, [0.42, 0.34, 0.03], [0, 1.52, 0.03]);
  kit.box(S.white, [0.2, 0.06, 0.012], [0, 1.66, 0.05]);
  kit.block(S.glass, [0.36, 0.025, 0.26], [0, 1.94, 0.04], [0.5, 0, 0]);
  return kit.build();
}

export function pebble(): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const position = geometry.getAttribute('position');
  const random = randomStream(17);
  const swell = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i).toFixed(2)},${position.getY(i).toFixed(2)},${position.getZ(i).toFixed(2)}`;
    const k = swell.get(key) ?? 0.65 + random() * 0.7;
    swell.set(key, k);
    position.setXYZ(i, position.getX(i) * k, position.getY(i) * k * 0.55, position.getZ(i) * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}
