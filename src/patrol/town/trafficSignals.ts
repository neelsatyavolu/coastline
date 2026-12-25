/** Traffic lights over the junctions that have them, and stop signs where the side streets do not. */
import * as THREE from 'three';
import { hazed } from '../../world/atmosphere';
import type { Breakables } from './breakables';
import { createFallen, type Fallen } from './fallen';
import { PROFILES, type Road, type Town, type TownNode } from './layout';
import { Builder, PART } from './parts';
import { sampleAt } from './path';
import type { Instanced, Put } from './rings';
import { phases, signal } from './signals';

/** Lit lenses are shown this close (m). */
const LENS_REACH = 700;
const LENSES = 600;

interface Head { readonly x: number; readonly z: number; readonly yaw: number; readonly node: number; readonly road: number; out: boolean }

export interface Signals {
  /** Shows each head's light near a point, and moves any falling mast. */
  update(x: number, z: number, dt: number): void;
  /** Puts away the fallen. */
  clear(): void;
}

const MAST = 0x2e3336;
/** Where the two heads hang, as shares of the arm. */
const HANGS = [0.45, 0.85] as const;

/** A mast with its arm along +Z and its heads on it, for one that has been knocked down. */
function mast(reach: number): THREE.BufferGeometry {
  const b = new Builder();
  b.box(-0.13, 0.13, 0, 6.8, -0.13, 0.13, PART.steel, MAST);
  b.box(-0.08, 0.08, 6.4, 6.56, 0, reach, PART.steel, MAST);
  for (const along of HANGS) b.box(-0.19, 0.19, 5.2, 6.5, reach * along - 0.21, reach * along + 0.21, PART.steel, 0x15181b);
  return b.build();
}

/** Where a road meets a junction: a point `setback` metres short of it, and the way traffic arrives. */
function approach(node: TownNode, road: Road, setback: number) {
  const arriving = road.to === node.id;
  const s = arriving ? road.path.length - node.radius + setback : node.radius - setback;
  const p = sampleAt(road.path, Math.max(0, Math.min(road.path.length, s)));
  const tx = arriving ? p.tx : -p.tx, tz = arriving ? p.tz : -p.tz;
  return { x: p.x, z: p.z, tx, tz, rx: -tz, rz: tx, yaw: Math.atan2(-tx, -tz) };
}

function lens(group: THREE.Group, colour: number, glow: number): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 10, 6),
    hazed(new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: glow })), LENSES);
  mesh.frustumCulled = false;
  mesh.count = 0;
  group.add(mesh);
  return mesh;
}

/** Builds them all. The masts and the stop signs can be knocked down. */
export function plantSignals(t: Town, group: THREE.Group, instanced: Instanced, paint: THREE.Material, breakables: Breakables): Signals {
  const cube = new THREE.BoxGeometry().translate(0, 0.5, 0);
  const heads: Head[] = [];
  const poles = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: MAST, roughness: 0.5 })), { reach: 900, shadow: true });
  const housings = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.6 })), { reach: 900 });
  const steel = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.5 })), { reach: 300 });
  const stops = instanced(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 8).rotateX(Math.PI / 2).rotateZ(Math.PI / 8),
    hazed(new THREE.MeshStandardMaterial({ color: 0xb3141b, roughness: 0.5 })), { reach: 400 });

  const down = new Map<Road['cls'], Fallen>();
  const fallenFor = (cls: Road['cls'], reach: number): Fallen => {
    let fallen = down.get(cls);
    if (!fallen) down.set(cls, fallen = createFallen(group, mast(reach), paint));
    return fallen;
  };

  for (const node of t.nodes) {
    const signalled = !!phases(node.id);
    if (!signalled && node.roads.length < 3) continue;
    for (const id of node.roads) {
      const road = t.roads[id]!;
      if (!signalled) {
        if (road.cls !== 'local') continue;
        const a = approach(node, road, 1);
        const out = PROFILES.local.kerb + 0.9;
        const x = a.x + a.rx * out, z = a.z + a.rz * out;
        breakables.add({ x, z, hw: 0.1, hd: 0.1, yaw: a.yaw, height: 2.2, colour: 0xb3141b, kind: 'metal', parts: [
          [steel, steel(x, 0, z, 0.07, 2.2, 0.07, a.yaw)], [stops, stops(x - a.tx * 0.06, 2.45, z - a.tz * 0.06, 1, 1, 1, a.yaw)],
        ] });
        continue;
      }
      const prof = PROFILES[road.cls];
      const a = approach(node, road, 3);
      const px = a.x + a.rx * (prof.walk - 0.8), pz = a.z + a.rz * (prof.walk - 0.8);
      const reach = prof.walk - 0.8 - prof.lanes[0]! * 0.8;
      const over = Math.atan2(-a.rx, -a.rz);
      const parts: (readonly [Put, number])[] = [
        [poles, poles(px, 0, pz, 0.26, 6.8, 0.26, a.yaw)],
        [poles, poles(px - a.rx * reach / 2, 6.4, pz - a.rz * reach / 2, 0.16, 0.16, reach, over)],
      ];
      const own: Head[] = [];
      for (const along of HANGS) {
        const x = px - a.rx * reach * along, z = pz - a.rz * reach * along;
        parts.push([housings, housings(x, 5.2, z, 0.42, 1.3, 0.38, a.yaw)]);
        own.push({ x: x - a.tx * 0.2, z: z - a.tz * 0.2, yaw: a.yaw, node: node.id, road: id, out: false });
      }
      heads.push(...own);
      const fallen = fallenFor(road.cls, reach);
      const dark = (out: boolean) => { for (const head of own) head.out = out; };
      breakables.add({
        x: px, z: pz, hw: 0.13, hd: 0.13, yaw: a.yaw, height: 0.7, colour: MAST, kind: 'metal', keep: 0.82, parts,
        broken(vx, vz) { fallen.fell(px, pz, over, vx, vz); dark(true); },
        mended() { dark(false); },
      });
    }
  }

  // Red at full glow tone-maps to orange and reads as amber: it is kept dimmer.
  const lenses = { red: lens(group, 0xff2a12, 0.8), amber: lens(group, 0xffa21a, 3), green: lens(group, 0x22f08a, 3) };
  const heights = { red: 5.95, amber: 5.55, green: 5.15 } as const;
  const matrix = new THREE.Matrix4();
  const show = (cx: number, cz: number): void => {
    for (const mesh of Object.values(lenses)) mesh.count = 0;
    for (const head of heads) {
      if (head.out || Math.abs(head.x - cx) > LENS_REACH || Math.abs(head.z - cz) > LENS_REACH) continue;
      const state = signal(head.node, head.road);
      const mesh = lenses[state];
      if (mesh.count < LENSES) mesh.setMatrixAt(mesh.count++, matrix.makeTranslation(head.x, heights[state], head.z));
    }
    for (const mesh of Object.values(lenses)) mesh.instanceMatrix.needsUpdate = true;
  };
  return {
    update(x, z, dt) {
      for (const fallen of down.values()) fallen.update(dt);
      show(x, z);
    },
    clear() { for (const fallen of down.values()) fallen.clear(); },
  };
}
