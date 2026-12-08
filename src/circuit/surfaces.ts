/**
 * The circuit's surfaces: rolling grass ground that meets the track level and
 * fades into a far plain, the asphalt with the darker rubbered racing line on
 * it, white edge lines, red and white kerbs at the corners, and the run-off
 * beyond them: gravel traps and painted paved run-off where `runoff.ts` puts
 * them. Every ribbon is built along the centre line, one row per track sample.
 */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { smoothstep } from '../core/math';
import { noise1 } from '../core/noise';
import { KERB, kerbs } from './ground';
import type { RacingLine } from './line';
import { runoffMap, type Runoff } from './runoff';
import { type Track } from './track';

/** How far out the detailed ground runs beyond the track, m. */
const GROUND_MARGIN = 900;
const GROUND_CELL = 8;
/** The ground meets the track's height this far out, then rolls away, m. */
const FLAT = 30;
const ROLL = 90;
/** Over its last stretch the detailed ground settles to the far plain's height, m. */
const EDGE_FADE = 350;
const PLAIN_LEVEL = 4;

/** A strip along the track between offsets `from` and `to` (from < to), at `lift` above it, where `keep` allows. */
function ribbon(
  track: Track, from: (i: number) => number, to: (i: number) => number, lift: number,
  colour?: (i: number) => THREE.Color, keep: (i: number) => boolean = () => true,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colours: number[] = [];
  const index: number[] = [];
  const spacing = track.length / track.count;
  const plain = new THREE.Color(1, 1, 1);
  for (let k = 0; k <= track.count; k++) {
    const i = k % track.count;
    const h = track.heading[i]!;
    const rx = Math.cos(h);
    const rz = Math.sin(h);
    for (const u of [from(i), to(i)]) {
      positions.push(track.x[i]! + rx * u, track.y[i]! + lift, track.z[i]! + rz * u);
      uvs.push(u / 7, (k * spacing) / 7);
      const c = colour?.(i) ?? plain;
      colours.push(c.r, c.g, c.b);
    }
    if (k < track.count && keep(i)) {
      const a = k * 2;
      // Counter-clockwise seen from above, so the faces point up.
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Nearest sample's height and distance from the centre line, searching every fourth sample. */
function nearTrack(track: Track, x: number, z: number): { y: number; d: number } {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < track.count; i += 4) {
    const d = (track.x[i]! - x) ** 2 + (track.z[i]! - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { y: track.y[best]!, d: Math.sqrt(bestD) };
}

interface Bounds { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }

const boundsCache = new WeakMap<Track, Bounds>();

/** The detailed ground's extent. */
function groundBounds(track: Track): Bounds {
  const known = boundsCache.get(track);
  if (known) return known;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    minX = Math.min(minX, track.x[i]!);
    maxX = Math.max(maxX, track.x[i]!);
    minZ = Math.min(minZ, track.z[i]!);
    maxZ = Math.max(maxZ, track.z[i]!);
  }
  const bounds = { minX: minX - GROUND_MARGIN, maxX: maxX + GROUND_MARGIN, minZ: minZ - GROUND_MARGIN, maxZ: maxZ + GROUND_MARGIN };
  boundsCache.set(track, bounds);
  return bounds;
}

/** Height of the drawn ground at a point, for the ground itself and for placing scenery on it. */
export function sceneryHeight(track: Track, x: number, z: number): number {
  const { y, d } = nearTrack(track, x, z);
  const hills = 6 + 14 * noise1(x / 430, 31) + 9 * noise1(z / 360, 32) + 4 * noise1((x + z) / 150, 33);
  // Down a little from the track at its edge so the asphalt never sinks into it.
  const t = smoothstep(FLAT, FLAT + ROLL, d);
  const near = (y - 0.06) * (1 - t) + Math.max(hills, y - 12) * t;
  const b = groundBounds(track);
  const edge = Math.min(x - b.minX, b.maxX - x, z - b.minZ, b.maxZ - z);
  const settle = 1 - smoothstep(0, EDGE_FADE, edge);
  return near * (1 - settle) + PLAIN_LEVEL * settle;
}

function groundGeometry(track: Track): THREE.BufferGeometry {
  const b = groundBounds(track);
  const width = b.maxX - b.minX;
  const depth = b.maxZ - b.minZ;
  const geometry = new THREE.PlaneGeometry(width, depth, Math.ceil(width / GROUND_CELL), Math.ceil(depth / GROUND_CELL))
    .rotateX(-Math.PI / 2);
  geometry.translate((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const colours = new Float32Array(position.count * 3);
  for (let v = 0; v < position.count; v++) {
    const x = position.getX(v);
    const z = position.getZ(v);
    position.setY(v, sceneryHeight(track, x, z));
    uv.setXY(v, x / 9, z / 9);
    // Patches of richer and drier grass.
    const tone = 0.5 + 0.5 * noise1(x / 37 + z / 53, 34);
    const dry = Math.max(0, noise1(x / 260 - z / 190, 35));
    colours.set([0.42 + 0.12 * tone + 0.2 * dry, 0.5 + 0.1 * tone + 0.06 * dry, 0.26 + 0.05 * tone], v * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The plain round the detailed ground, out to the horizon. */
function plain(track: Track, material: THREE.Material): THREE.Mesh {
  const b = groundBounds(track);
  const size = 40000;
  const geometry = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let v = 0; v < uv.count; v++) uv.setXY(v, uv.getX(v) * size / 9, uv.getY(v) * size / 9);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set((b.minX + b.maxX) / 2, PLAIN_LEVEL - 0.25, (b.minZ + b.maxZ) / 2);
  mesh.receiveShadow = true;
  return mesh;
}

const repeat = (texture: THREE.Texture, colour: boolean): THREE.Texture => {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

/** The run-off of `kind` on one side, from the kerb (or the edge of the asphalt) to the wall. */
function runoffStrip(track: Track, side: 1 | -1, kind: Runoff, kerbed: Uint8Array, material: THREE.Material): THREE.Mesh {
  const map = runoffMap(track);
  const kinds = side > 0 ? map.right : map.left;
  const wall = side > 0 ? track.wallRight : track.wallLeft;
  const near = (i: number): number => track.halfWidth + (kerbed[i] ? KERB : 0.35);
  const far = (i: number): number => Math.max(near(i) + 1, wall[i]! - 0.4);
  const mesh = new THREE.Mesh(
    ribbon(track, (i) => (side > 0 ? near(i) : -far(i)), (i) => (side > 0 ? far(i) : -near(i)), 0.03, undefined,
      (i) => kinds[i] === kind),
    material,
  );
  mesh.receiveShadow = true;
  return mesh;
}

/** A painted band just beyond the kerb on paved run-off, green like a modern circuit's. */
function paintedBand(track: Track, side: 1 | -1, kerbed: Uint8Array, material: THREE.Material): THREE.Mesh {
  const map = runoffMap(track);
  const kinds = side > 0 ? map.right : map.left;
  const near = (i: number): number => track.halfWidth + (kerbed[i] ? KERB : 0.35);
  const far = (i: number): number => near(i) + 2.6;
  return new THREE.Mesh(
    ribbon(track, (i) => (side > 0 ? near(i) : -far(i)), (i) => (side > 0 ? far(i) : -near(i)), 0.04, undefined,
      (i) => kinds[i] === 'paved'),
    material,
  );
}

export async function createSurfaces(track: Track, line: RacingLine, loader: Loader): Promise<THREE.Group> {
  const [asphalt, asphaltNormal, asphaltRough, grassMap, grassNormal, gravelMap] = await Promise.all([
    loader.texture('tex/asphalt_diff.webp', { colour: true }),
    loader.texture('tex/asphalt_nor.webp'),
    loader.texture('tex/asphalt_rough.webp'),
    loader.texture('tex/grass_diff.webp', { colour: true }),
    loader.texture('tex/grass_nor.webp'),
    loader.texture('tex/gravel_diff.webp', { colour: true }),
  ]);
  for (const t of [asphalt, grassMap, gravelMap]) repeat(t, true);
  for (const t of [asphaltNormal, asphaltRough, grassNormal]) repeat(t, false);
  const group = new THREE.Group();
  group.name = 'surfaces';

  const grass = new THREE.MeshStandardMaterial({ map: grassMap, normalMap: grassNormal, vertexColors: true, roughness: 0.95 });
  const ground = new THREE.Mesh(groundGeometry(track), grass);
  ground.receiveShadow = true;
  const far = plain(track, new THREE.MeshStandardMaterial({ map: grassMap, color: 0x8d9a5e, roughness: 1 }));

  const road = new THREE.Mesh(
    ribbon(track, () => -track.halfWidth - 0.4, () => track.halfWidth + 0.4, 0.02),
    new THREE.MeshStandardMaterial({ map: asphalt, normalMap: asphaltNormal, roughnessMap: asphaltRough, color: 0x8a8a8a }),
  );
  road.receiveShadow = true;

  // Rubber laid down where the cars run, darkest along the line itself.
  const rubber = new THREE.Mesh(
    ribbon(track, (i) => line.offset[i]! - 1.6, (i) => line.offset[i]! + 1.6, 0.025),
    new THREE.MeshStandardMaterial({
      color: 0x0c0c0c, roughness: 0.55, transparent: true, opacity: 0.3, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1,
    }),
  );
  rubber.receiveShadow = true;

  const paint = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
  const edge = (side: 1 | -1): THREE.Mesh => new THREE.Mesh(
    ribbon(track, () => (side > 0 ? track.halfWidth - 0.45 : -track.halfWidth + 0.2),
      () => (side > 0 ? track.halfWidth - 0.2 : -track.halfWidth + 0.45), 0.035),
    paint,
  );

  const kerbed = kerbs(track);
  const spacing = track.length / track.count;
  const red = new THREE.Color(0xc8201a);
  const white = new THREE.Color(0xf2f2ee);
  const stripe = (i: number): THREE.Color => (Math.floor((i * spacing) / 3) % 2 === 0 ? red : white);
  const kerbMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
  const kerb = (side: 1 | -1): THREE.Mesh => {
    const inner = side * track.halfWidth;
    const outer = side * (track.halfWidth + KERB);
    const mesh = new THREE.Mesh(
      ribbon(track, () => (side > 0 ? inner : outer), () => (side > 0 ? outer : inner), 0.05, stripe, (i) => kerbed[i] === 1),
      kerbMaterial,
    );
    mesh.receiveShadow = true;
    return mesh;
  };

  const gravel = new THREE.MeshStandardMaterial({ map: gravelMap, color: 0xe6d6b4, roughness: 1 });
  const paved = new THREE.MeshStandardMaterial({ map: asphalt, normalMap: asphaltNormal, color: 0x9c9c98, roughness: 0.9 });
  const green = new THREE.MeshStandardMaterial({ color: 0x2f7d4a, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  group.add(ground, far, road, rubber, edge(1), edge(-1), kerb(1), kerb(-1));
  for (const side of [1, -1] as const) {
    group.add(
      runoffStrip(track, side, 'gravel', kerbed, gravel),
      runoffStrip(track, side, 'paved', kerbed, paved),
      paintedBand(track, side, kerbed, green),
    );
  }
  return group;
}
