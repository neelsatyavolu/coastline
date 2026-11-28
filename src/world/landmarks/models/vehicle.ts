import * as THREE from 'three';
import type { Kit, Point } from '../kit';
import { S } from '../surfaces';

/** A road wheel with its axle along X. */
export function wheel(kit: Kit, at: Point, radius: number): void {
  const turn: Point = [0, 0, Math.PI / 2];
  kit.add(new THREE.CylinderGeometry(radius, radius, 0.28, 14), S.rubber, { at, turn });
  kit.add(new THREE.CylinderGeometry(radius * 0.52, radius * 0.52, 0.31, 12), S.chrome, { at, turn });
}
