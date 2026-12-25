/** Small things along the streets and in the fields: hydrants, bus shelters, benches, bins, ways in, and vines. */
import * as THREE from 'three';
import { hash } from '../../core/noise';
import { hazed } from '../../world/atmosphere';
import type { Breakables } from './breakables';
import { shrubGeometry } from './geometry';
import { NEAR_SHRUB } from './greenery';
import { KERB, PROFILES, type Town } from './layout';
import { leafyMaterial } from './leafy';
import { walkMaterial } from './materials';
import { mouthFinder } from './mouths';
import { Builder, livery, LIVERY, PART } from './parts';
import { sampleAt } from './path';
import type { Instanced, Put } from './rings';


function hydrant(): THREE.BufferGeometry {
  const b = new Builder();
  const red = 0xc2301f;
  b.box(-0.2, 0.2, 0, 0.08, -0.2, 0.2, PART.plain, red);
  b.box(-0.12, 0.12, 0.08, 0.62, -0.12, 0.12, PART.plain, red);
  b.box(-0.16, 0.16, 0.6, 0.68, -0.16, 0.16, PART.plain, red);
  b.box(-0.09, 0.09, 0.68, 0.8, -0.09, 0.09, PART.plain, 0xe6e1d5);
  b.box(-0.24, 0.24, 0.4, 0.52, -0.06, 0.06, PART.plain, 0xe6e1d5);
  return b.build();
}

function shelter(): THREE.BufferGeometry {
  const b = new Builder();
  for (const x of [-1.9, 1.9]) for (const z of [-0.7, 0.6]) b.box(x - 0.05, x + 0.05, 0, 2.5, z - 0.05, z + 0.05, PART.steel, 0x3a4144);
  b.box(-2.1, 2.1, 2.5, 2.6, -0.9, 0.9, PART.steel, 0x3a4144);
  b.box(-1.85, 1.85, 0.4, 0.46, -0.55, -0.15, PART.plain, 0x7a5a3c);
  b.box(-1.85, 1.85, 0.1, 0.16, -0.72, -0.68, PART.steel, 0x3a4144);
  b.box(-1.85, 1.85, 0.7, 0.75, -0.72, -0.68, PART.steel, 0x3a4144);
  b.box(-1.85, 1.85, 1.6, 1.65, -0.72, -0.68, PART.steel, 0x3a4144);
  // The advertisement at one end, lit at night, and the stop's flag.
  b.box(1.86, 1.98, 0.25, 2.15, -0.65, 0.55, PART.steel, 0x23282a);
  b.panel('right', 1.98, -0.6, 0.5, 0.3, 2.1, 0.01, PART.poster);
  b.panel('left', 1.86, -0.6, 0.5, 0.3, 2.1, 0.01, PART.poster);
  b.box(-2.7, -2.64, 0, 2.9, 0.4, 0.46, PART.steel, 0x9aa0a4);
  b.box(-2.95, -2.39, 2.3, 2.9, 0.41, 0.45, PART.plain, 0x1f5f9e);
  return b.build();
}

function cabinet(): THREE.BufferGeometry {
  const b = new Builder();
  b.box(-0.6, 0.6, 0, 0.12, -0.35, 0.35, PART.concrete, 0xb9b2a4);
  b.box(-0.5, 0.5, 0.12, 1.3, -0.28, 0.28, PART.steel, 0x6f7f72);
  b.box(-0.55, 0.55, 1.3, 1.36, -0.32, 0.32, PART.steel, 0x6f7f72);
  return b.build();
}

function basket(): THREE.BufferGeometry {
  const b = new Builder();
  b.box(-0.28, 0.28, 0, 0.85, -0.28, 0.28, PART.steel, 0x2f3b36);
  b.box(-0.32, 0.32, 0.85, 0.95, -0.32, 0.32, PART.steel, 0x222a27);
  return b.build();
}

const LEAVES = [0x5b7532, 0x66803a, 0x526c30, 0x70853c];

export function plantFurniture(t: Town, instanced: Instanced, paint: THREE.Material, stone: THREE.Texture, breakables: Breakables,
  mouths: readonly (readonly [number, number])[]): void {
  const small = { reach: 260, shadow: true, extras: LIVERY } as const;
  const hydrants = instanced(hydrant(), paint, small);
  const cabinets = instanced(cabinet(), paint, small);
  const baskets = instanced(basket(), paint, small);
  const shelters = instanced(shelter(), paint, { ...small, reach: 420 });
  const nearMouth = mouthFinder(mouths);
  const clear = (x: number, z: number, r: number) => !nearMouth(x, z, r)
    && !t.sites.some((site) => Math.hypot(site.x + Math.sin(site.yaw) * (site.hd + site.front) - x, site.z + Math.cos(site.yaw) * (site.hd + site.front) - z) < 6);

  for (const road of t.roads) {
    if (road.cls === 'highway') continue;
    const { kerb, walk } = PROFILES[road.cls];
    const main = road.cls === 'arterial';
    for (let s = 34; s < road.path.length - 34; s += 41) {
      const roll = hash(road.id, Math.round(s));
      const side = hash(road.id, Math.round(s) + 7) < 0.5 ? 1 : -1;
      const p = sampleAt(road.path, s);
      const rx = -p.tz * side, rz = p.tx * side;
      const at = (out: number) => [p.x + rx * out, p.z + rz * out] as const;
      const yaw = Math.atan2(-rx, -rz);
      const drop = (put: Put, out: number, hw: number, hd: number, height: number, colour: number, kind: 'metal' | 'plastic') => {
        const [x, z] = at(out);
        if (!clear(x, z, 4.5)) return;
        const id = put(x, KERB, z, 1, 1, 1, yaw, undefined, livery(0xffffff, 0xffffff, hash(road.id, Math.round(s) + 3)));
        breakables.add({ x, z, hw, hd, yaw, height, colour, kind, parts: [[put, id]] });
      };
      if (roll < 0.22) drop(hydrants, kerb + 0.55, 0.2, 0.2, 0.8, 0xc2301f, 'metal');
      else if (roll < 0.34) drop(cabinets, walk + 0.9, 0.5, 0.3, 1.3, 0x6f7f72, 'metal');
      else if (main && roll < 0.5) drop(baskets, kerb + 0.6, 0.3, 0.3, 0.95, 0x2f3b36, 'plastic');
      else if (main && roll < 0.6) drop(shelters, walk - 0.9, 2, 0.8, 2.5, 0x3a4144, 'metal');
    }
  }

  // The ways in to the landmarks' lots, over the sidewalk, and paths to the parks.
  const ways = instanced(new THREE.BoxGeometry().translate(0, 0.5, 0), walkMaterial(stone), { reach: 420 });
  const { kerb, walk } = PROFILES.arterial;
  for (const site of t.sites) {
    if (site.kind === 'vineyard' || site.kind === 'tower') continue;
    const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
    const drive = site.kind !== 'playground' && site.kind !== 'court';
    const length = walk - kerb + 1.6;
    const out = site.hd + site.front + (walk - kerb) / 2 - 0.4;
    for (const a of drive ? [-site.hw * 0.62, site.hw * 0.62] : [0]) {
      ways(site.x + c * a + s * out, 0, site.z - s * a + c * out, drive ? 7 : 2.4, KERB + 0.014, length, site.yaw);
    }
  }

  // Vines on posts, in rows running with the road.
  const leaves = leafyMaterial();
  const vines = [
    instanced(shrubGeometry(), leaves, { reach: NEAR_SHRUB, shadow: true }),
    instanced(shrubGeometry(0), leaves, { from: NEAR_SHRUB, reach: 300, shadow: true }),
  ];
  const post = instanced(new THREE.BoxGeometry().translate(0, 0.5, 0), hazed(new THREE.MeshStandardMaterial({ color: 0x7d6a54, roughness: 0.95 })), { reach: 200 });
  for (const site of t.sites) {
    if (site.kind !== 'vineyard') continue;
    const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
    for (let b = -site.hd + 1; b <= site.hd - 1; b += 2.8) {
      for (let a = -site.hw + 1.6; a <= site.hw - 1.6; a += 3.2) {
        const x = site.x + c * a + s * b, z = site.z - s * a + c * b;
        const roll = hash(Math.round(x * 3), Math.round(z * 3));
        const ids = vines.map((vine) => vine(x, 0.42, z, 3.7, 1.05 + roll * 0.4, 1, site.yaw + (roll < 0.5 ? Math.PI : 0), LEAVES[Math.floor(roll * 97 % 1 * LEAVES.length)]));
        const stake = post(x + c * 1.6, 0, z - s * 1.6, 0.07, 1.6, 0.07, site.yaw);
        breakables.add({ x, z, hw: 1.6, hd: 0.3, yaw: site.yaw, height: 1.35, colour: 0x5e7a33, kind: 'hedge', parts: [...vines.map((vine, k) => [vine, ids[k]!] as const), [post, stake]] });
      }
    }
  }
}
