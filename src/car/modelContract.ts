/**
 * What every built car model must provide, shared by the asset pipeline
 * (scripts/assets/optimize-car.mjs), the runtime (carModel.ts), the lab and the tests.
 *
 * Frame: metres, +X to the driver's right, +Y up with the tyres touching y = 0,
 * -Z forward. Node layout under the scene root:
 *
 *   car
 *     body, overhead, [steering, screen, mirrors, lamps_head, lamps_brake, overhead_cover]
 *     hub_FL (at the hub; steers; holds the calipers, may have no mesh)
 *       spin_FL (origin at the hub; rolls about its local x; rotation holds any camber)
 *     ... the same for FR, RL, RR
 */

export const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const;
export type WheelKey = (typeof WHEELS)[number];

export const REQUIRED_NODES: readonly string[] = [
  'car', 'body', 'overhead', ...WHEELS.flatMap((w) => [`hub_${w}`, `spin_${w}`]),
];
/** Present when the source model allows it. */
export const OPTIONAL_NODES: readonly string[] = [
  'steering', 'screen', 'mirrors', 'lamps_head', 'lamps_brake', 'overhead_cover',
];

/** Per-car limits from the plan's global constraints. */
export const LIMITS = { bytes: 6_000_000, triangles: 350_000, draws: 60 } as const;

/** Extras written by the pipeline. */
export interface HubExtras { readonly radius: number }
export interface SpinExtras { readonly camber: number }
export interface SteeringExtras { readonly axis: readonly [number, number, number] }

type Vec3 = [number, number, number];
type Mat4 = number[];

export interface GlbNode {
  readonly name: string;
  readonly parent: number | null;
  /** Column-major, relative to the parent. */
  readonly local: Mat4;
  readonly world: Mat4;
  /** Bounds of the node's own mesh in its local frame, or null. */
  readonly meshBox: { min: Vec3; max: Vec3 } | null;
  readonly triangles: number;
  readonly draws: number;
  readonly extras: Record<string, unknown>;
}

export interface GlbSummary {
  readonly nodes: readonly GlbNode[];
  readonly triangles: number;
  readonly draws: number;
  /** Bounds of every mesh in the scene frame. */
  readonly box: { min: Vec3; max: Vec3 };
  readonly assetExtras: Record<string, unknown>;
  node(name: string): GlbNode | undefined;
}

interface Gltf {
  asset?: { extras?: Record<string, unknown> };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    name?: string; children?: number[]; mesh?: number; matrix?: number[];
    translation?: number[]; rotation?: number[]; scale?: number[]; extras?: Record<string, unknown>;
  }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors?: { count: number; componentType: number; normalized?: boolean; min?: number[]; max?: number[] }[];
}

/** Reads the JSON chunk of a binary glTF. */
export function readGlbJson(bytes: Uint8Array): Gltf {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a binary glTF file');
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error('The first GLB chunk is not JSON');
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))) as Gltf;
}

export function composeMatrix(t: readonly number[], q: readonly number[], s: readonly number[]): Mat4 {
  const [x, y, z, w] = q as [number, number, number, number];
  const [sx, sy, sz] = s as Vec3;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    t[0]!, t[1]!, t[2]!, 1,
  ];
}

export function multiply(a: readonly number[], b: readonly number[]): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  }
  return out;
}

export function apply(m: readonly number[], [x, y, z]: readonly number[]): Vec3 {
  return [
    m[0]! * x! + m[4]! * y! + m[8]! * z! + m[12]!,
    m[1]! * x! + m[5]! * y! + m[9]! * z! + m[13]!,
    m[2]! * x! + m[6]! * y! + m[10]! * z! + m[14]!,
  ];
}

/** Divisor that turns a normalized integer back into -1..1 or 0..1. */
const NORMALIZED: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

function boxOf(gltf: Gltf, meshIndex: number): { min: Vec3; max: Vec3 } | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const primitive of gltf.meshes?.[meshIndex]?.primitives ?? []) {
    const accessor = gltf.accessors?.[primitive.attributes.POSITION!];
    if (!accessor?.min || !accessor.max) continue;
    const scale = accessor.normalized ? NORMALIZED[accessor.componentType] ?? 1 : 1;
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, accessor.min[a]! / scale);
      max[a] = Math.max(max[a]!, accessor.max[a]! / scale);
    }
  }
  return min[0] === Infinity ? null : { min, max };
}

const corners = ({ min, max }: { min: Vec3; max: Vec3 }): Vec3[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);

/** Node tree, bounds and triangle counts of a built car, from the GLB's JSON alone. */
export function summariseGlb(bytes: Uint8Array): GlbSummary {
  const gltf = readGlbJson(bytes);
  const source = gltf.nodes ?? [];
  const parents = new Map<number, number>();
  source.forEach((n, i) => n.children?.forEach((c) => parents.set(c, i)));
  const nodes: GlbNode[] = [];
  const worldOf = (i: number): Mat4 => {
    const n = source[i]!;
    const local = n.matrix ?? composeMatrix(n.translation ?? [0, 0, 0], n.rotation ?? [0, 0, 0, 1], n.scale ?? [1, 1, 1]);
    const parent = parents.get(i);
    return parent === undefined ? local : multiply(worldOf(parent), local);
  };
  const box = { min: [Infinity, Infinity, Infinity] as Vec3, max: [-Infinity, -Infinity, -Infinity] as Vec3 };
  source.forEach((n, i) => {
    const local = n.matrix ?? composeMatrix(n.translation ?? [0, 0, 0], n.rotation ?? [0, 0, 0, 1], n.scale ?? [1, 1, 1]);
    const world = worldOf(i);
    const primitives = n.mesh === undefined ? [] : gltf.meshes?.[n.mesh]?.primitives ?? [];
    const triangles = primitives.reduce((sum, p) => {
      const count = gltf.accessors?.[p.indices ?? p.attributes.POSITION!]?.count ?? 0;
      return sum + ((p.mode ?? 4) === 4 ? count / 3 : 0);
    }, 0);
    const meshBox = n.mesh === undefined ? null : boxOf(gltf, n.mesh);
    if (meshBox) {
      for (const corner of corners(meshBox)) {
        const p = apply(world, corner);
        for (let a = 0; a < 3; a++) {
          box.min[a] = Math.min(box.min[a]!, p[a]!);
          box.max[a] = Math.max(box.max[a]!, p[a]!);
        }
      }
    }
    nodes.push({
      name: n.name ?? '', parent: parents.get(i) ?? null, local, world, meshBox,
      triangles, draws: primitives.length, extras: n.extras ?? {},
    });
  });
  return {
    nodes,
    triangles: nodes.reduce((sum, n) => sum + n.triangles, 0),
    draws: nodes.reduce((sum, n) => sum + n.draws, 0),
    box,
    assetExtras: gltf.asset?.extras ?? {},
    node: (name) => nodes.find((n) => n.name === name),
  };
}

/** Centre of a node's mesh in its parent's frame: for `spin_*`, relative to the hub. */
export function meshCentreInParent(node: GlbNode): Vec3 | null {
  if (!node.meshBox) return null;
  const { min, max } = node.meshBox;
  return apply(node.local, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]);
}

/** Where a node's origin sits in the scene frame. */
export const originOf = (node: GlbNode): Vec3 => [node.world[12]!, node.world[13]!, node.world[14]!];
