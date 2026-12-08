/** The finish gate: two posts, a chequered beam across the road and a green board. */
import * as THREE from 'three';
import { hazed } from '../world/atmosphere';
import { widen } from '../world/lanes';
import { lateralX, roadY } from '../world/road';
import { FOG, SEA, SIGN, boardMaterial, loadSignFont, paintedTexture, plate } from './signs';

/** Narrow-road offsets of the posts, just outside the barriers. */
const POST_LAND = -8.2;
const POST_SEA = 7.3;
const BEAM = 5.6;
const CHECK = 0.35;

export interface Gate {
  readonly group: THREE.Group;
  /** Stands the gate at distance `s`, or puts it away. */
  show(s: number | null, originS: number): void;
}

/** `label` is the word on the board. */
export async function createGate(label = 'Finish'): Promise<Gate> {
  await loadSignFont();
  const green = hazed(new THREE.MeshStandardMaterial({ color: new THREE.Color(SIGN), roughness: 0.5, metalness: 0.3 }));
  const chequers = paintedTexture(64, 64, (c) => {
    c.fillStyle = FOG;
    c.fillRect(0, 0, 64, 64);
    c.fillStyle = SEA;
    c.fillRect(0, 0, 32, 32);
    c.fillRect(32, 32, 32, 32);
  });
  chequers.wrapS = THREE.RepeatWrapping;
  chequers.magFilter = THREE.NearestFilter;
  const band = boardMaterial(chequers);

  const cube = new THREE.BoxGeometry(1, 1, 1);
  const bar = (material: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(cube, material);
    mesh.castShadow = true;
    return mesh;
  };
  const posts = [bar(green), bar(green)] as const;
  const beam = bar(green);
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(1, 2 * CHECK), band);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.3), boardMaterial(paintedTexture(768, 192, plate(SIGN, FOG, [label]))));
  const group = new THREE.Group();
  group.name = 'finish gate';
  const across = new THREE.Group();
  across.add(beam, strip, board);
  group.add(...posts, across);
  group.visible = false;
  let stood: number | null = null;

  const build = (s: number): void => {
    const y = roadY(s);
    const ends = [widen(s, POST_LAND), widen(s, POST_SEA)] as const;
    ends.forEach((u, i) => {
      // Sunk a little further than the road, so no gap shows on sloping ground.
      posts[i]!.scale.set(0.32, BEAM + 3, 0.32);
      posts[i]!.position.set(lateralX(s, u), y + (BEAM - 3) / 2, 0);
    });
    const [left, right] = [lateralX(s, ends[0]), lateralX(s, ends[1])];
    const span = right - left;
    across.position.set((left + right) / 2, y + BEAM, 0);
    beam.scale.set(span + 0.32, 0.24, 0.24);
    strip.scale.x = span;
    strip.position.set(0, -0.12 - CHECK, 0.02);
    chequers.repeat.x = span / (2 * CHECK);
    board.position.set(0, 0.8, 0.02);
  };

  return {
    group,
    show(s, originS) {
      group.visible = s !== null;
      if (s === null) return;
      group.position.z = originS - s;
      if (s === stood) return;
      stood = s;
      build(s);
    },
  };
}
