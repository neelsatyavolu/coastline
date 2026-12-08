/**
 * The circuit's surfaces: rolling grass ground that meets the track level,
 * the asphalt, its white edge lines, and red and white kerbs at the corners.
 * Every ribbon is built along the centre line, one row per track sample.
 */
import * as THREE from 'three';
import type { Loader } from '../core/assets';
import { clamp, smoothstep } from '../core/math';
import { noise1 } from '../core/noise';
import { KERB, kerbs } from './ground';
import { type Track } from './track';

/** How far out the ground runs beyond the track, m. */
const GROUND_MARGIN = 700;
const GROUND_CELL = 8;
/** The ground meets the track's height this far out, then rolls away, m. */
const FLAT = 30;
const ROLL = 90;

/** A strip along the track between offsets `from` and `to`, at `lift` above it, where `keep` allows. */
function ribbon(
  track: Track, from: (i: number) => number, to: (i: number) => number, lift: number,
  colour?: (i: number) => THREE.Color, keep: (i: number) => boolean = () => true,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colours: number[] = [];
  const index: number[] = [];
  const spacing = track.length / track.count;
  for (let k = 0; k <= track.count; k++) {
    const i = k % track.count;
    const h = track.heading[i]!;
    const rx = Math.cos(h);
    const rz = Math.sin(h);
    for (const u of [from(i), to(i)]) {
      positions.push(track.x[i]! + rx * u, track.y[i]! + lift, track.z[i]! + rz * u);
      uvs.push(u / 7, (k * spacing) / 7);
      const c = colour?.(i) ?? new THREE.Color(1, 1, 1);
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

function groundGeometry(track: Track): THREE.BufferGeometry {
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
  const width = maxX - minX + 2 * GROUND_MARGIN;
  const depth = maxZ - minZ + 2 * GROUND_MARGIN;
  const nx = Math.ceil(width / GROUND_CELL);
  const nz = Math.ceil(depth / GROUND_CELL);
  const geometry = new THREE.PlaneGeometry(width, depth, nx, nz).rotateX(-Math.PI / 2);
  geometry.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const colours = new Float32Array(position.count * 3);
  const grass = new THREE.Color();
  for (let v = 0; v < position.count; v++) {
    const x = position.getX(v);
    const z = position.getZ(v);
    const { y, d } = nearTrack(track, x, z);
    const hills = 6 + 14 * noise1(x / 430, 31) + 9 * noise1(z / 360, 32) + 4 * noise1((x + z) / 150, 33);
    // Down a little from the track at its edge so the asphalt never sinks into it.
    const t = smoothstep(FLAT, FLAT + ROLL, d);
    position.setY(v, (y - 0.06) * (1 - t) + Math.max(hills, y - 12) * t);
    const tone = 0.5 + 0.5 * noise1(x / 37 + z / 53, 34);
    grass.setRGB(0.42 + 0.12 * tone, 0.5 + 0.1 * tone, 0.26 + 0.05 * tone);
    colours.set([grass.r, grass.g, grass.b], v * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

const repeat = (texture: THREE.Texture, colour: boolean): THREE.Texture => {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

export async function createSurfaces(track: Track, loader: Loader): Promise<THREE.Group> {
  const [asphalt, asphaltNormal, asphaltRough, grassMap, grassNormal] = await Promise.all([
    loader.texture('tex/asphalt_diff.webp', { colour: true }),
    loader.texture('tex/asphalt_nor.webp'),
    loader.texture('tex/asphalt_rough.webp'),
    loader.texture('tex/grass_diff.webp', { colour: true }),
    loader.texture('tex/grass_nor.webp'),
  ]);
  for (const t of [asphalt, grassMap]) repeat(t, true);
  for (const t of [asphaltNormal, asphaltRough, grassNormal]) repeat(t, false);
  const group = new THREE.Group();
  group.name = 'surfaces';

  const ground = new THREE.Mesh(groundGeometry(track), new THREE.MeshStandardMaterial({
    map: grassMap, normalMap: grassNormal, vertexColors: true, roughness: 0.95,
  }));
  const groundUv = ground.geometry.getAttribute('uv') as THREE.BufferAttribute;
  const span = ground.geometry.boundingBox ?? (ground.geometry.computeBoundingBox(), ground.geometry.boundingBox!);
  for (let v = 0; v < groundUv.count; v++) groundUv.setXY(v, groundUv.getX(v) * (span.max.x - span.min.x) / 9, groundUv.getY(v) * (span.max.z - span.min.z) / 9);
  ground.receiveShadow = true;

  const road = new THREE.Mesh(
    ribbon(track, () => -track.halfWidth - 0.4, () => track.halfWidth + 0.4, 0.02),
    new THREE.MeshStandardMaterial({ map: asphalt, normalMap: asphaltNormal, roughnessMap: asphaltRough, color: 0x9a9a9a }),
  );
  road.receiveShadow = true;

  const paint = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
  const edge = (side: 1 | -1): THREE.Mesh => new THREE.Mesh(
    ribbon(track, () => side * (track.halfWidth - 0.45), () => side * (track.halfWidth - 0.2), 0.035),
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

  group.add(ground, road, edge(1), edge(-1), kerb(1), kerb(-1));
  return group;
}

/** Height of the drawn ground at a point well away from the track, for placing scenery. */
export function sceneryHeight(track: Track, x: number, z: number): number {
  const { y, d } = nearTrack(track, x, z);
  const hills = 6 + 14 * noise1(x / 430, 31) + 9 * noise1(z / 360, 32) + 4 * noise1((x + z) / 150, 33);
  const t = smoothstep(FLAT, FLAT + ROLL, d);
  return (y - 0.06) * (1 - t) + Math.max(hills, y - 12) * t;
}

export const clampToTrack = (track: Track, u: number): number => clamp(u, -track.halfWidth, track.halfWidth);
