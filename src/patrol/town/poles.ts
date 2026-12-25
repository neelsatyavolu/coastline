/** Wooden utility poles down one side of each neighbourhood street, with sagging wires between them. */
import * as THREE from 'three';
import { hazed } from '../../world/atmosphere';
import { PROFILES, type Town } from './layout';
import { sampleAt } from './path';
import type { Breakables } from './breakables';
import type { Instanced } from './rings';

const SPACING = 42;
const HEIGHT = 9.5;
/** Wire heights and offsets along the crossarm. */
const WIRES = [[-0.9, HEIGHT - 0.25], [0, HEIGHT - 0.25], [0.9, HEIGHT - 0.25], [0, HEIGHT - 2.1]] as const;
const SAG = 0.7;
/** Where a pole snaps when a car hits it; the wires hold up the rest. */
const SNAP = 2.4;
const PIECES = 6;
export const REACH = 700;
/** How close a pole may stand to a driveway or a junction. */
const DRIVE_CLEAR = 3.5;
const JUNCTION_CLEAR = 14;

interface Pole { x: number; z: number; ax: number; az: number }

function polesAlong(t: Town, mouths: readonly (readonly [number, number])[]): Pole[][] {
  const lines: Pole[][] = [];
  const near = (x: number, z: number) => mouths.some(([mx, mz]) => Math.abs(mx - x) < DRIVE_CLEAR && Math.abs(mz - z) < DRIVE_CLEAR);
  for (const road of t.roads) {
    if (road.cls !== 'local' || road.path.length < SPACING * 1.5) continue;
    const side = road.id % 2 ? 1 : -1;
    const out = PROFILES.local.walk + 0.7;
    const start = t.nodes[road.from]!.radius + JUNCTION_CLEAR, end = road.path.length - t.nodes[road.to]!.radius - JUNCTION_CLEAR;
    const line: Pole[] = [];
    for (let s = start; s <= end; s += SPACING) {
      let p = sampleAt(road.path, s);
      let x = p.x - p.tz * out * side, z = p.z + p.tx * out * side;
      // Step along a little to clear a driveway, or leave this pole out.
      for (const shift of [4, -4]) {
        if (!near(x, z)) break;
        p = sampleAt(road.path, Math.min(end, Math.max(start, s + shift)));
        x = p.x - p.tz * out * side;
        z = p.z + p.tx * out * side;
      }
      if (near(x, z)) continue;
      line.push({ x, z, ax: -p.tz, az: p.tx });
    }
    if (line.length >= 2) lines.push(line);
  }
  return lines;
}

export function utilityLines(t: Town, mouths: readonly (readonly [number, number])[], instanced: Instanced, breakables: Breakables): THREE.LineSegments {
  const lines = polesAlong(t, mouths);
  const wood = hazed(new THREE.MeshStandardMaterial({ color: 0x6b5643, roughness: 0.95 }));
  const shafts = instanced(new THREE.CylinderGeometry(0.11, 0.15, 1, 7).translate(0, 0.5, 0), wood, { reach: REACH, shadow: true });
  const arms = instanced(new THREE.BoxGeometry().translate(0, 0.5, 0), wood, { reach: REACH });
  const cans = instanced(new THREE.CylinderGeometry(0.24, 0.24, 1, 8).translate(0, 0.5, 0),
    hazed(new THREE.MeshStandardMaterial({ color: 0x8a9196, roughness: 0.5, metalness: 0.3 })), { reach: REACH });
  const wire: number[] = [];
  for (const line of lines) {
    line.forEach((pole, i) => {
      const yaw = Math.atan2(pole.ax, pole.az);
      const foot = shafts(pole.x, 0, pole.z, 1, SNAP, 1, 0);
      shafts(pole.x, SNAP, pole.z, 0.8, HEIGHT - SNAP, 0.8, 0);
      breakables.add({ x: pole.x, z: pole.z, hw: 0.15, hd: 0.15, yaw, height: SNAP, colour: 0x6b5643, kind: 'wood', keep: 0.8, parts: [[shafts, foot]] });
      arms(pole.x, HEIGHT - 0.3, pole.z, 0.1, 0.12, 2.2, yaw);
      if (i % 3 === 1) cans(pole.x + pole.ax * 0.3, HEIGHT - 3.2, pole.z + pole.az * 0.3, 1, 0.9, 1);
      const next = line[i + 1];
      if (!next) return;
      for (const [along, y] of WIRES) {
        const x0 = pole.x + pole.ax * along, z0 = pole.z + pole.az * along;
        const x1 = next.x + next.ax * along, z1 = next.z + next.az * along;
        for (let k = 0; k < PIECES; k++) {
          for (const f of [k / PIECES, (k + 1) / PIECES]) {
            wire.push(x0 + (x1 - x0) * f, y - SAG * 4 * f * (1 - f), z0 + (z1 - z0) * f);
          }
        }
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
  const wires = new THREE.LineSegments(geometry, hazed(new THREE.LineBasicMaterial({ color: 0x1d2022 })));
  wires.name = 'Wires';
  return wires;
}
