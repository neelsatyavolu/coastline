/** Flat leaf cards: the building block of every plant and tree crown. */
import * as THREE from 'three';

export interface Card {
  /** Corners in order: bottom-left, bottom-right, top-right, top-left. */
  readonly corners: readonly THREE.Vector3[];
  readonly normal: THREE.Vector3;
  /** Added to the instance's atlas cell. */
  readonly cellOffset: number;
  /** Light reaching the card: below 1 deep inside a crown. */
  readonly shade: number;
}

const UVS = [0, 0, 1, 0, 1, 1, 0, 1] as const;

export const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

export function cardGeometry(cards: readonly Card[]): THREE.BufferGeometry {
  const count = cards.length * 4;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const leafUv = new Float32Array(count * 2);
  const cell = new Float32Array(count);
  const shade = new Float32Array(count);
  const index: number[] = [];
  cards.forEach((card, c) => {
    const first = c * 4;
    card.corners.forEach((p, i) => {
      position.set([p.x, p.y, p.z], (first + i) * 3);
      normal.set([card.normal.x, card.normal.y, card.normal.z], (first + i) * 3);
      leafUv.set([UVS[i * 2]!, UVS[i * 2 + 1]!], (first + i) * 2);
      cell[first + i] = card.cellOffset;
      shade[first + i] = card.shade;
    });
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('leafUv', new THREE.BufferAttribute(leafUv, 2));
  geometry.setAttribute('cellOffset', new THREE.BufferAttribute(cell, 1));
  geometry.setAttribute('shade', new THREE.BufferAttribute(shade, 1));
  geometry.setIndex(index);
  return geometry;
}

/** An upright plane through `angle`, leaning outward at the top. */
function upright(angle: number, offset: number, lean: number, height: number): Card {
  const across = v(Math.cos(angle) * 0.5, 0, Math.sin(angle) * 0.5);
  const out = v(-Math.sin(angle), 0, Math.cos(angle));
  const foot = out.clone().multiplyScalar(offset);
  const head = out.clone().multiplyScalar(offset + lean).setY(height);
  return {
    corners: [
      foot.clone().sub(across), foot.clone().add(across),
      head.clone().add(across), head.clone().sub(across),
    ],
    normal: out.multiplyScalar(0.45).setY(1).normalize(),
    cellOffset: 0,
    shade: 1,
  };
}

/** Three crossed planes, one unit wide and tall, for grass and flowers. */
export function tuftGeometry(): THREE.BufferGeometry {
  return cardGeometry([0, 1, 2].map((i) => upright((i / 3) * Math.PI, 0.1, 0.12, 1)));
}

/** A rounder clump for shrubs: crossed planes under a tilted cap. */
export function bushGeometry(): THREE.BufferGeometry {
  const sides = [0, 1, 2].map((i) => upright((i / 3) * Math.PI + 0.3, 0.13, 0.1, 1));
  const cap = [0, 1].map((i): Card => {
    const turn = new THREE.Euler(0.38, i * 3.1, 0, 'YXZ');
    return {
      corners: [v(-0.42, 0, 0.42), v(0.42, 0, 0.42), v(0.42, 0, -0.42), v(-0.42, 0, -0.42)]
        .map((p) => p.applyEuler(turn).add(v(0, 0.6 + i * 0.09, 0))),
      normal: v(0, 1, 0),
      cellOffset: 0,
      shade: 1.05,
    };
  });
  return cardGeometry([...sides, ...cap]);
}

/** Overlapping near-flat planes for ground cover seen from above. */
export function matGeometry(): THREE.BufferGeometry {
  const up = v(0, 1, 0);
  return cardGeometry([0, 1, 2].map((i): Card => {
    const angle = i * 2.1;
    const turn = (x: number, y: number, z: number): THREE.Vector3 =>
      v(x, y, z).applyAxisAngle(up, angle).add(v(Math.cos(angle) * 0.2, 0, Math.sin(angle) * 0.2));
    return {
      corners: [turn(-0.42, 0.12 + i * 0.07, 0.42), turn(0.42, 0.12 + i * 0.07, 0.42),
        turn(0.42, 0.34 + i * 0.07, -0.42), turn(-0.42, 0.34 + i * 0.07, -0.42)],
      normal: up,
      cellOffset: 0,
      shade: 1,
    };
  }));
}
