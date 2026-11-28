/** A grey whale passing offshore: it blows, rolls its back clear and sounds. */
import * as THREE from 'three';
import { hash, noise2 } from '../../core/noise';
import { hazed } from '../atmosphere';
import { roadX } from '../road';
import type { Spout } from './spray';

/** One whale is met in each stretch of this length. */
const SPACING = 1900;
/** Seconds from one breath to the next, and how long the back shows. */
export const BREATH = 21;
export const SURFACED = 6.5;
const SWIM = 1.8;

export interface WhaleState {
  readonly x: number;
  readonly s: number;
  /** Height of the back's origin; well below zero while diving. */
  readonly y: number;
  readonly pitch: number;
  /** Seconds since surfacing, or null while down. */
  readonly breath: number | null;
}

/** The whale of the stretch just ahead, as a pure function of time. */
export function whaleAt(time: number, carS: number): WhaleState {
  const cell = Math.floor((carS + 250) / SPACING);
  const clock = time + hash(cell, 771) * BREATH;
  const since = clock % BREATH;
  const home = (cell + 0.35 + 0.3 * hash(cell, 772)) * SPACING;
  // The run starts over every eighth breath, always while it is deep down.
  const s = home + ((Math.floor(clock / BREATH) % 8) - 4) * BREATH * SWIM + since * SWIM;
  const x = roadX(home) + 290 + hash(cell, 773) * 170;
  if (since >= SURFACED) return { x, s, y: -9, pitch: 0, breath: null };
  const t = since / SURFACED;
  // Up quickly, level while breathing, then head down into the dive.
  const y = -2.5 + 1.75 * Math.sin(Math.PI * Math.min(1, t * 1.05));
  return { x, s, y, pitch: (0.5 - t) * 0.34, breath: since };
}

/** A long low back with a ridge of knuckles, blotched grey, nose towards -Z. */
function whaleGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 28, 18);
  const position = geometry.getAttribute('position');
  const colours = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    // The body thins towards the tail.
    const taper = 1 - Math.max(0, z) * 0.6;
    const fin = Math.exp(-((z - 0.34) ** 2) * 90) * 0.75
      + Math.max(0, Math.sin(z * 34)) * 0.07 * Math.max(0, z - 0.4);
    position.setXYZ(i, x * 1.5 * taper, y * 1.3 * taper + fin * Math.max(0, y) ** 6, z * 7);
    // Barnacled, mottled skin.
    const blotch = noise2(x * 5 + z * 9, y * 5 + z * 4, 774);
    const shade = 0.028 + Math.max(0, blotch) * 0.09;
    colours.set([shade * 0.92, shade, shade * 1.08], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export interface Whale {
  readonly mesh: THREE.Mesh;
  /** Moves the whale and returns its blow while one is hanging in the air. */
  update(time: number, carS: number, originS: number): Spout | null;
}

export function createWhale(): Whale {
  const mesh = new THREE.Mesh(
    whaleGeometry(),
    hazed(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.05 })),
  );
  mesh.rotation.order = 'YXZ';
  return {
    mesh,
    update(time, carS, originS) {
      const state = whaleAt(time, carS);
      mesh.visible = state.breath !== null;
      if (state.breath === null) return null;
      mesh.position.set(state.x, state.y, originS - state.s);
      // Swimming up the coast, towards -Z.
      mesh.rotation.set(state.pitch, 0, 0);
      const age = state.breath - 0.7;
      return age >= 0 && age < 4.5 ? { x: state.x, s: state.s + 3.8, age } : null;
    },
  };
}
