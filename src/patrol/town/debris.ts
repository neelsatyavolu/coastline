/** Bits that fly off when a car goes through a fence, hedge, mailbox or bin. */
import * as THREE from 'three';
import { ownDepth } from '../../render/instancedDepth';
import { hazed } from '../../world/atmosphere';
import type { Breakable, Stuff } from './breakables';

const MOST = 260;
const LIFE = 3.2;
const GRAVITY = 14;
/** Pieces per thing, and each piece's size (m). */
const PIECES: Readonly<Record<Stuff, { count: number; size: readonly [number, number, number] }>> = {
  wood: { count: 9, size: [0.14, 1.1, 0.03] },
  hedge: { count: 12, size: [0.22, 0.16, 0.2] },
  metal: { count: 3, size: [0.3, 0.24, 0.45] },
  plastic: { count: 4, size: [0.5, 0.6, 0.08] },
};

interface Piece {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  rx: number; ry: number; spin: number; age: number;
  size: readonly [number, number, number];
}

export function createDebris() {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    hazed(new THREE.MeshStandardMaterial({ roughness: 0.85 })), MOST);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  ownDepth(mesh);
  const pieces: Piece[] = [];
  const colours: THREE.Color[] = [];
  const place = new THREE.Object3D();
  const spread = (by: number): number => (Math.random() - 0.5) * by;

  return {
    mesh,
    /** Throws `thing` about, along the way the car was going (m/s). */
    burst(thing: Breakable, vx: number, vz: number): void {
      const { count, size } = PIECES[thing.kind];
      const along = Math.cos(thing.yaw), across = -Math.sin(thing.yaw);
      for (let i = 0; i < count; i++) {
        if (pieces.length >= MOST) { pieces.shift(); colours.shift(); }
        const a = spread(2 * thing.hw), carry = 0.35 + Math.random() * 0.5;
        pieces.push({
          x: thing.x + along * a, y: 0.2 + Math.random() * thing.height, z: thing.z + across * a,
          vx: vx * carry + spread(4), vy: 2 + Math.random() * 4.5, vz: vz * carry + spread(4),
          rx: Math.random() * 6, ry: Math.random() * 6, spin: spread(18), age: 0, size,
        });
        colours.push(new THREE.Color(thing.colour).multiplyScalar(0.8 + Math.random() * 0.35));
      }
    },
    update(dt: number): void {
      if (!pieces.length && !mesh.count) return;
      for (let i = pieces.length - 1; i >= 0; i--) {
        const p = pieces[i]!;
        p.age += dt;
        if (p.age > LIFE) { pieces.splice(i, 1); colours.splice(i, 1); continue; }
        p.vy -= GRAVITY * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        p.rx += p.spin * dt;
        if (p.y > 0.08) continue;
        p.y = 0.08;
        p.vy = p.vy < -2 ? -p.vy * 0.3 : 0;
        const drag = Math.exp(-5 * dt);
        p.vx *= drag; p.vz *= drag; p.spin *= drag;
      }
      pieces.forEach((p, i) => {
        // Shrinks away at the end rather than vanishing.
        const left = Math.min(1, (LIFE - p.age) * 2.5);
        place.position.set(p.x, p.y, p.z);
        place.rotation.set(p.rx, p.ry, 0);
        place.scale.set(p.size[0] * left, p.size[1] * left, p.size[2] * left);
        place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
        mesh.setColorAt(i, colours[i]!);
      });
      mesh.count = pieces.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    },
    clear(): void { pieces.length = colours.length = 0; },
  };
}
