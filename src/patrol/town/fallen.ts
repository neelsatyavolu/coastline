/** Lamp posts knocked off their bases: each topples the way the car was going and lies there. */
import * as THREE from 'three';
import { ownDepth } from '../../render/instancedDepth';
import { livery, LIVERY } from './parts';

const MOST = 12;
/** Lying on its arm, rad. */
const DOWN = 1.52;
const PULL = 2.6;

interface Post { x: number; z: number; vx: number; vz: number; angle: number; spin: number; readonly turn: THREE.Quaternion; readonly axis: THREE.Vector3 }

export interface Fallen {
  fell(x: number, z: number, yaw: number, vx: number, vz: number): void;
  update(dt: number): void;
  clear(): void;
}

export function createFallen(group: THREE.Group, shape: THREE.BufferGeometry, material: THREE.Material): Fallen {
  const plain = livery(0xffffff, 0xffffff, 0);
  let at = 0;
  for (const [name, size] of Object.entries(LIVERY)) {
    const own = plain.slice(at, at += size);
    shape.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: MOST }, () => own).flat()), size));
  }
  const mesh = new THREE.InstancedMesh(shape, material, MOST);
  mesh.castShadow = mesh.receiveShadow = true;
  ownDepth(mesh);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  group.add(mesh);
  const posts: Post[] = [];
  const pose = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  let moving = false;

  return {
    fell(x, z, yaw, vx, vz) {
      if (posts.length === MOST) posts.shift();
      const speed = Math.hypot(vx, vz);
      if (speed < 0.1) [vx, vz] = [0, 0.1];
      const way = Math.hypot(vx, vz);
      posts.push({
        x, z, vx: vx * 0.3, vz: vz * 0.3, angle: 0.04, spin: Math.min(2.2, 0.5 + speed * 0.05),
        turn: new THREE.Quaternion().setFromAxisAngle(up, yaw), axis: new THREE.Vector3(vz / way, 0, -vx / way),
      });
      moving = true;
    },
    update(dt) {
      if (!moving) return;
      moving = false;
      const drag = Math.exp(-3 * dt);
      posts.forEach((p, i) => {
        p.x += p.vx * dt; p.z += p.vz * dt;
        p.vx *= drag; p.vz *= drag;
        if (p.angle < DOWN || p.spin < 0) {
          p.spin += PULL * Math.sin(p.angle + 0.05) * dt;
          p.angle += p.spin * dt;
          if (p.angle >= DOWN) {
            p.angle = DOWN;
            // One small bounce.
            p.spin = p.spin > 0.8 ? -p.spin * 0.18 : 0;
          }
        }
        if (p.angle < DOWN || p.spin !== 0 || Math.hypot(p.vx, p.vz) > 0.05) moving = true;
        pose.position.set(p.x, 0.12 * Math.sin(p.angle), p.z);
        pose.quaternion.setFromAxisAngle(p.axis, p.angle).multiply(p.turn);
        pose.updateMatrix();
        mesh.setMatrixAt(i, pose.matrix);
      });
      mesh.count = posts.length;
      mesh.visible = posts.length > 0;
      mesh.instanceMatrix.needsUpdate = true;
    },
    clear() {
      posts.length = mesh.count = 0;
      mesh.visible = moving = false;
    },
  };
}
