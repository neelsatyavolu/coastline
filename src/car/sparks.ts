/** Sparks thrown from wherever the bodywork is being hit or dragged. */
import * as THREE from 'three';
import { TOWN_GROUND } from '../patrol/town/ground';
import { patrolRoad } from '../world/roadProfile';
import { boxCoords, COAST_CORRIDOR, reachAcross } from './barriers';
import { bodyAhead, type CarSpec } from './catalog/types';
import type { CarState } from './physics';

const COUNT = 320;

export interface ContactSide {
  /** Offset from the car's centre to the point of contact, in world X and Z. */
  x: number;
  z: number;
}

/**
 * Which part of the car is touching: the flank against a barrier, otherwise the
 * nose when the hit slowed the car and the tail when it shoved it on.
 */
export function contactOffset(
  spec: CarSpec, car: Pick<CarState, 'x' | 'z' | 'heading' | 'vf'>, previousVf: number,
  out: ContactSide = { x: 0, z: 0 },
): ContactSide {
  const corridor = patrolRoad ? TOWN_GROUND.corridor : COAST_CORRIDOR;
  const { s, u } = boxCoords(spec, car.x, car.z, car.heading, corridor);
  const road = corridor.heading(s);
  const relative = car.heading - road;
  const extent = reachAcross(spec, relative);
  const side = u + extent > corridor.right(s) - 0.3 ? 1 : u - extent < corridor.left(s) + 0.3 ? -1 : 0;
  // The middle of the body, ahead of the centre of mass on some cars.
  const ahead = bodyAhead(spec);
  if (side !== 0) {
    out.x = Math.cos(road) * side * spec.halfWidth + Math.sin(car.heading) * ahead;
    out.z = Math.sin(road) * side * spec.halfWidth - Math.cos(car.heading) * ahead;
  } else {
    const end = (car.vf <= previousVf ? spec.halfLength : -spec.halfLength) + ahead;
    out.x = Math.sin(car.heading) * end;
    out.z = -Math.cos(car.heading) * end;
  }
  return out;
}

export interface Sparks {
  readonly lines: THREE.LineSegments;
  emit(at: THREE.Vector3, velocity: THREE.Vector3, out: ContactSide, count: number): void;
  update(dt: number): void;
  shift(dz: number): void;
}

export function createSparks(): Sparks {
  // Two vertices a spark: the hot head and a fading tail.
  const position = new Float32Array(COUNT * 6);
  const colour = new Float32Array(COUNT * 6);
  const head = new Float32Array(COUNT * 3);
  const velocity = new Float32Array(COUNT * 3);
  const life = new Float32Array(COUNT);
  const floor = new Float32Array(COUNT);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  const colours = new THREE.BufferAttribute(colour, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions).setAttribute('color', colours);
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  lines.frustumCulled = false;
  lines.renderOrder = 5;
  lines.visible = false;
  let next = 0;

  return {
    lines,
    emit(at, from, out, count) {
      for (let n = 0; n < count; n++) {
        const i = next;
        next = (next + 1) % COUNT;
        const spread = (): number => (Math.random() - 0.5) * 7;
        head[i * 3] = at.x + (Math.random() - 0.5) * 0.4;
        head[i * 3 + 1] = at.y + Math.random() * 0.3;
        head[i * 3 + 2] = at.z + (Math.random() - 0.5) * 0.4;
        // Carried along with the car, then flung back out from whatever was struck.
        velocity[i * 3] = from.x * (0.45 + Math.random() * 0.4) - out.x * Math.random() * 2.5 + spread();
        velocity[i * 3 + 1] = 0.5 + Math.random() * 4.5;
        velocity[i * 3 + 2] = from.z * (0.45 + Math.random() * 0.4) - out.z * Math.random() * 2.5 + spread();
        life[i] = 0.25 + Math.random() * 0.55;
        floor[i] = at.y - 0.4;
      }
    },
    update(dt) {
      let alive = false;
      for (let i = 0; i < COUNT; i++) {
        if (life[i]! <= 0) continue;
        life[i] = life[i]! - dt;
        const h = i * 3;
        velocity[h + 1] = velocity[h + 1]! - 9.8 * dt;
        for (let c = 0; c < 3; c++) head[h + c] = head[h + c]! + velocity[h + c]! * dt;
        if (head[h + 1]! < floor[i]!) {
          head[h + 1] = floor[i]!;
          velocity[h + 1] = -velocity[h + 1]! * 0.4;
        }
        const glow = Math.max(0, Math.min(1, life[i]! * 2.5));
        alive ||= glow > 0;
        for (let c = 0; c < 3; c++) {
          position[i * 6 + c] = head[h + c]!;
          // A spent spark collapses to a point, which draws nothing.
          position[i * 6 + 3 + c] = head[h + c]! - (glow > 0 ? velocity[h + c]! * 0.03 : 0);
        }
        colour[i * 6] = 12 * glow;
        colour[i * 6 + 1] = 5.6 * glow;
        colour[i * 6 + 2] = 1.5 * glow;
      }
      if (alive || lines.visible) {
        positions.needsUpdate = true;
        colours.needsUpdate = true;
      }
      lines.visible = alive;
    },
    shift(dz) {
      for (let i = 2; i < head.length; i += 3) head[i] = head[i]! + dz;
      for (let i = 2; i < position.length; i += 3) position[i] = position[i]! + dz;
      positions.needsUpdate = true;
    },
  };
}
