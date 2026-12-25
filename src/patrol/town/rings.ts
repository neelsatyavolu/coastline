/**
 * Instanced scenery drawn only in a ring round the driver. Each kind of thing keeps every
 * placement in cells of the map; as the driver moves or the camera turns, the cells in reach
 * and in view are copied into its meshes. Close by, rings are whole circles, for the shadows
 * of things behind the camera. Paired near and far versions of a thing swap on the same frame.
 */
import * as THREE from 'three';
import { ownDepth } from '../../render/instancedDepth';
import { covers, inSector, widened, type Sector } from './sector';

export const CELL = 80;
/** The rings are filled again after the driver moves this far. */
const STEP = 24;
/** Things this close cast shadows in the town: a little beyond the reach of the sun's shadow map. */
const SHADOW_REACH = 80;
const GRID = 128;
/** Metres from the middle of a cell to the far side of the largest thing placed in it. */
const CELL_RADIUS = CELL * Math.SQRT1_2 + 45;

export interface RingOptions {
  /** Drawn out to this distance; everywhere when left out. */
  readonly reach?: number;
  /** Drawn only from this distance, for the far version of something. */
  readonly from?: number;
  readonly shadow?: boolean;
  /** Draws the shadows of cut-out materials. */
  readonly depth?: THREE.Material;
  /** Extra per-instance attributes and their sizes. */
  readonly extras?: Readonly<Record<string, number>>;
}

export interface Put {
  /** Places one; returns its number, for `hide`. */
  (x: number, y: number, z: number, w?: number, h?: number, d?: number, yaw?: number, colour?: number, extra?: readonly number[]): number;
  /** Takes one away, or puts it back. */
  hide(id: number, hidden?: boolean): void;
  /** How many have been placed. */
  readonly count: number;
}

export type Instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, options?: RingOptions) => Put;

export interface Rings {
  readonly instanced: Instanced;
  /** Sorts everything placed so far into cells. Nothing can be placed after. */
  seal(): void;
  /** Refills the rings when the driver has moved or the camera turned. Without a `view`, things all the way round are drawn. */
  update(x: number, z: number, view?: Sector | null): void;
}

const cellOf = (v: number) => Math.max(0, Math.min(GRID - 1, Math.floor(v / CELL) + GRID / 2));

/** How far a point is from the nearest edge of a cell, 0 inside it. */
function cellDistance(i: number, j: number, x: number, z: number): number {
  const x0 = (i - GRID / 2) * CELL, z0 = (j - GRID / 2) * CELL;
  return Math.hypot(Math.max(x0 - x, 0, x - x0 - CELL), Math.max(z0 - z, 0, z - z0 - CELL));
}

interface Drawn { readonly mesh: THREE.InstancedMesh; readonly extras: readonly THREE.InstancedBufferAttribute[] }

function createRing(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, options: RingOptions, shadowReach: number) {
  const { reach = Infinity, from = 0, shadow = false } = options;
  const names = Object.keys(options.extras ?? {});
  const sizes = names.map((n) => options.extras![n]!);
  let matrices: number[] | Float32Array = [];
  let colours: number[] | Float32Array = [];
  let extras: (number[] | Float32Array)[] = names.map(() => []);
  let coloured = false;
  let count = 0;
  /** After sealing: the first instance of each cell, and where each placement ended up. */
  const starts = new Int32Array(GRID * GRID + 1);
  let ranks = new Int32Array(0);
  let cells = new Int32Array(0);
  /** For each cell now drawn, its first slot in the mesh and how many follow. */
  const drawn = new Map<number, readonly [number, number]>();
  /** The matrices of things taken away, to put back later. */
  const kept = new Map<number, Float32Array>();
  let made: Drawn | null = null;
  /** How many are drawn, and how many of those cast shadows. */
  let shown = 0, casting = 0;
  const pose = new THREE.Object3D();
  const tint = new THREE.Color();

  const put = (x: number, y: number, z: number, w = 1, h = 1, d = 1, yaw = 0, colour?: number, extra?: readonly number[]) => {
    pose.position.set(x, y, z);
    pose.rotation.set(0, yaw, 0);
    pose.scale.set(w, h, d);
    pose.updateMatrix();
    (matrices as number[]).push(...pose.matrix.elements);
    if (colour !== undefined) coloured = true;
    tint.setHex(colour ?? 0xffffff);
    (colours as number[]).push(tint.r, tint.g, tint.b);
    let at = 0;
    names.forEach((_, k) => {
      for (let n = 0; n < sizes[k]!; n++) (extras[k] as number[]).push(extra?.[at++] ?? 0);
    });
    return count++;
  };

  const make = (capacity: number): Drawn => {
    const own = new THREE.BufferGeometry();
    own.index = geometry.index;
    for (const [name, attribute] of Object.entries(geometry.attributes)) own.setAttribute(name, attribute);
    const attributes = names.map((name, k) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * sizes[k]!), sizes[k]!);
      own.setAttribute(name, attribute);
      return attribute;
    });
    const mesh = new THREE.InstancedMesh(own, material, capacity);
    if (coloured) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    if (options.depth) mesh.customDepthMaterial = options.depth;
    else if (shadow) ownDepth(mesh);
    if (shadow) {
      // The first in the list are the ones close enough to cast shadows.
      mesh.onBeforeShadow = () => { mesh.count = casting; };
      mesh.onAfterShadow = () => { mesh.count = shown; };
    }
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return { mesh, extras: attributes };
  };

  /** The most instances any place on the map can have in reach, from a table of running sums. */
  const mostWithin = (radius: number): number => {
    const r = Math.ceil((radius + STEP) / CELL) + 1;
    if (!Number.isFinite(radius) || r >= GRID) return count;
    const sums = new Int32Array((GRID + 1) * (GRID + 1));
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const n = starts[i * GRID + j + 1]! - starts[i * GRID + j]!;
        sums[(i + 1) * (GRID + 1) + j + 1] = n + sums[i * (GRID + 1) + j + 1]! + sums[(i + 1) * (GRID + 1) + j]! - sums[i * (GRID + 1) + j]!;
      }
    }
    let most = 0;
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const i0 = Math.max(0, i - r), i1 = Math.min(GRID, i + r + 1), j0 = Math.max(0, j - r), j1 = Math.min(GRID, j + r + 1);
        most = Math.max(most, sums[i1 * (GRID + 1) + j1]! - sums[i0 * (GRID + 1) + j1]! - sums[i1 * (GRID + 1) + j0]! + sums[i0 * (GRID + 1) + j0]!);
      }
    }
    return most;
  };

  const seal = () => {
    cells = new Int32Array(count);
    for (let n = 0; n < count; n++) cells[n] = cellOf(matrices[n * 16 + 12]!) * GRID + cellOf(matrices[n * 16 + 14]!);
    for (const c of cells) starts[c + 1]!++;
    for (let c = 0; c < GRID * GRID; c++) starts[c + 1]! += starts[c]!;
    const next = starts.slice();
    ranks = new Int32Array(count);
    for (let n = 0; n < count; n++) ranks[n] = next[cells[n]!]!++;
    const sorted = (from: ArrayLike<number>, size: number) => {
      const to = new Float32Array(count * size);
      for (let n = 0; n < count; n++) for (let k = 0; k < size; k++) to[ranks[n]! * size + k] = from[n * size + k]!;
      return to;
    };
    matrices = sorted(matrices, 16);
    colours = sorted(colours, 3);
    extras = extras.map((e, k) => sorted(e, sizes[k]!));
    if (!count) return;
    made = make(Math.max(1, mostWithin(reach)));
  };

  const fill = (x: number, z: number, view: Sector | null) => {
    if (!made) return;
    drawn.clear();
    const { mesh, extras: attributes } = made;
    const far = Number.isFinite(reach) ? Math.ceil(reach / CELL) + 1 : GRID;
    const ci = cellOf(x), cj = cellOf(z);
    const near: number[] = [], rest: number[] = [];
    for (let i = Math.max(0, ci - far); i <= Math.min(GRID - 1, ci + far); i++) {
      for (let j = Math.max(0, cj - far); j <= Math.min(GRID - 1, cj + far); j++) {
        const cell = i * GRID + j;
        if (starts[cell] === starts[cell + 1]) continue;
        const distance = cellDistance(i, j, x, z);
        if (distance >= reach || distance < from) continue;
        if (distance < shadowReach) near.push(cell);
        else if (!view || inSector(view, (i - GRID / 2 + 0.5) * CELL, (j - GRID / 2 + 0.5) * CELL, CELL_RADIUS)) rest.push(cell);
      }
    }
    let at = 0;
    const copy = (cell: number): void => {
      const a = starts[cell]!;
      const n = Math.min(starts[cell + 1]! - a, mesh.instanceMatrix.count - at);
      mesh.instanceMatrix.array.set((matrices as Float32Array).subarray(a * 16, (a + n) * 16), at * 16);
      mesh.instanceColor?.array.set((colours as Float32Array).subarray(a * 3, (a + n) * 3), at * 3);
      attributes.forEach((attribute, k) => {
        const size = sizes[k]!;
        attribute.array.set((extras[k] as Float32Array).subarray(a * size, (a + n) * size), at * size);
      });
      drawn.set(cell, [at, n]);
      at += n;
    };
    near.forEach(copy);
    casting = at;
    rest.forEach(copy);
    shown = mesh.count = at;
    mesh.castShadow = shadow && casting > 0;
    // An empty one would still cost the setup of a draw.
    mesh.visible = at > 0;
    if (!mesh.visible) return;
    for (const attribute of [mesh.instanceMatrix, mesh.instanceColor, ...attributes]) {
      if (!attribute) continue;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, at * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  };

  const hide = (id: number, hidden = true) => {
    const at = ranks[id]! * 16;
    const saved = kept.get(id);
    if (hidden === (saved !== undefined)) return;
    if (hidden) {
      kept.set(id, (matrices as Float32Array).slice(at, at + 12));
      (matrices as Float32Array).fill(0, at, at + 12);
    } else {
      (matrices as Float32Array).set(saved!, at);
      kept.delete(id);
    }
    const slots = drawn.get(cells[id]!);
    const offset = ranks[id]! - starts[cells[id]!]!;
    if (!made || !slots || offset >= slots[1]) return;
    const matrix = made.mesh.instanceMatrix;
    const slot = (slots[0] + offset) * 16;
    matrix.array.set((matrices as Float32Array).subarray(at, at + 16), slot);
    matrix.addUpdateRange(slot, 16);
    matrix.needsUpdate = true;
  };

  return { put: Object.defineProperty(Object.assign(put, { hide }), 'count', { get: () => count }) as unknown as Put, seal, fill };
}

/** Things within `shadowReach` metres of the driver cast shadows. */
export function createRings(group: THREE.Group, shadowReach = SHADOW_REACH): Rings {
  const rings: ReturnType<typeof createRing>[] = [];
  let lastX = Infinity, lastZ = Infinity;
  let cut: Sector | null = null;
  return {
    instanced(geometry, material, options = {}) {
      const ring = createRing(group, geometry, material, options, shadowReach);
      rings.push(ring);
      return ring.put;
    },
    seal() { for (const ring of rings) ring.seal(); },
    update(x, z, view = null) {
      if (Math.hypot(x - lastX, z - lastZ) < STEP && covers(cut, view)) return;
      lastX = x;
      lastZ = z;
      cut = view && widened(view);
      for (const ring of rings) ring.fill(x, z, cut);
    },
  };
}
