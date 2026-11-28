/**
 * Hero sea stacks and arches standing off the coast, grown from noise and drawn
 * with the terrain's own rock so they match the cliffs they broke away from.
 */
import * as THREE from 'three';
import { clamp01, lerp, smoothstep } from '../../core/math';
import { hash, noise2, ridged2 } from '../../core/noise';
import { CHUNK_LENGTH } from '../chunkTypes';
import { lateralX } from '../road';
import { shoreline } from '../terrainMesh';
import { SHOULDER } from '../terrain';

const SPACING = 540;

export interface Landform {
  readonly kind: 'stacks' | 'arch';
  readonly seed: number;
  readonly s: number;
  readonly u: number;
}

/** The landform in a stretch of coast, if that stretch has one. */
export function landformInCell(cell: number): Landform | null {
  if (hash(cell, 811) < 0.25) return null;
  const s = cell * SPACING + 90 + hash(cell, 812) * (SPACING - 180);
  const kind = hash(cell, 813) < 0.38 ? 'arch' : 'stacks';
  const u = SHOULDER + shoreline(s) + lerp(30, 75, hash(cell, 814));
  return { kind, seed: cell, s, u };
}

export function landformsInChunk(index: number): Landform[] {
  const from = index * CHUNK_LENGTH;
  const to = from + CHUNK_LENGTH;
  const first = Math.floor(from / SPACING);
  return [first, first + 1].flatMap((cell) => {
    const form = landformInCell(cell);
    return form && form.s >= from && form.s < to ? [form] : [];
  });
}

interface Shell {
  readonly position: number[];
  readonly splat: number[];
  readonly index: number[];
}

/** Adds a tube of `rows` rings of `sides` points, joined with outward faces. */
function tube(shell: Shell, rows: number, sides: number, point: (row: number, side: number) => THREE.Vector3Tuple): void {
  const first = shell.position.length / 3;
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= sides; j++) {
      const p = point(i / rows, (j % sides) / sides);
      shell.position.push(...p);
    }
  }
  const across = sides + 1;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < sides; j++) {
      const a = first + i * across + j;
      shell.index.push(a, a + 1, a + across, a + 1, a + across + 1, a + across);
    }
  }
}

/** Strata ledges: the radius steps in and out with height. */
function ledged(height: number, seed: number): number {
  const at = height / 3.1 + noise2(height / 9, seed, 91);
  const step = at - Math.floor(at);
  return (smoothstep(0.0, 0.25, step) - smoothstep(0.55, 1, step)) * 0.16;
}

/** How far a stack's face stands from its axis, `h` of the way up. */
function stackFace(radius: number, height: number, seed: number, h: number, angle: number): number {
  const y = -2.5 + (height + 2.5) * h;
  const foot = 1 + 0.55 * Math.pow(1 - h, 4);
  // The last rows close over into the crown.
  const crown = Math.sqrt(clamp01((1 - h) / 0.1));
  const buttress = ridged2(Math.cos(angle) * 1.7 + seed, Math.sin(angle) * 1.7 + y / 13, 3, 93) - 0.55;
  const chunks = noise2(Math.cos(angle) * 4.5 + y / 4.5, Math.sin(angle) * 4.5 - y / 6 + seed, 94);
  return radius * (foot - 0.3 * h) * (1 + buttress * 0.75 + chunks * 0.2 + ledged(y, seed)) * crown;
}

/**
 * The widest a stack stands within the reach of the swell, along a bearing in
 * the XZ plane (0 towards +X, turning towards +Z).
 */
export function stackWaterline(part: LandformPart, angle: number): number {
  let widest = 0;
  for (const y of [-0.7, 0, 0.7]) {
    const h = (y + 2.5) / (part.height + 2.5);
    widest = Math.max(widest, stackFace(part.radius, part.height, part.seed, h, angle));
  }
  return widest;
}

/** One tapering, leaning column of rock with a rounded, grassy crown. */
function stack(shell: Shell, x: number, z: number, radius: number, height: number, seed: number): void {
  const lean = noise2(seed * 1.7, 0.3, 92) * 0.14;
  tube(shell, 26, 30, (h, turn) => {
    const angle = -turn * Math.PI * 2;
    const y = -2.5 + (height + 2.5) * h;
    const crown = Math.sqrt(clamp01((1 - h) / 0.1));
    const r = stackFace(radius, height, seed, h, angle);
    const knobs = h >= 0.9 ? noise2(angle * 2, h * 30 + seed, 95) * 0.7 * crown : 0;
    // Teeth of harder rock stand up round the crown, and none at the very apex, where the rings meet.
    const teeth = (ridged2(Math.cos(angle) * 2.4 + seed, Math.sin(angle) * 2.4, 2, 98) - 0.45)
      * height * 0.24 * smoothstep(0.72, 0.9, h) * smoothstep(1, 0.9, h);
    return [x + Math.cos(angle) * r + lean * y, y + knobs + teeth, z + Math.sin(angle) * r];
  });
}

/** A point on an arch's skin, `t` of the way from one foot to the other. */
function archPoint(span: number, height: number, seed: number, t: number, turn: number): THREE.Vector3Tuple {
  const along = Math.PI * (1 - t);
  const angle = turn * Math.PI * 2;
  const foot = Math.pow(Math.abs(Math.cos(along)), 3);
  const cx = Math.cos(along) * span;
  const cy = Math.pow(Math.max(0, Math.sin(along)), 0.6) * height - 3;
  const rough = ridged2(t * 9 + seed, turn * 5, 3, 96) - 0.55;
  const lumps = noise2(t * 17, turn * 9 + seed, 97) * 0.22 + ledged(cy + Math.sin(angle) * 3, seed);
  const thick = (3.1 + foot * 3.4) * (1 + rough * 0.7 + lumps);
  const wide = (4.4 + foot * 3.2) * (1 + rough * 0.55 + lumps);
  // Cross-section in the plane across the arch: "out" points away from the opening.
  const nx = Math.cos(along);
  const ny = Math.sin(along);
  const out = Math.cos(angle) * thick;
  return [Math.sin(angle) * wide, cy + ny * out, -cx - nx * out];
}

/** A natural bridge along the coast: two heavy legs joined overhead. */
function arch(shell: Shell, x: number, z: number, span: number, height: number, seed: number): void {
  tube(shell, 56, 22, (t, turn) => {
    const [px, py, pz] = archPoint(span, height, seed, t, turn);
    return [x + px, py, z + pz];
  });
}

/**
 * Where one leg of an arch stands in the swell: offsets in the XZ plane from the
 * arch's centre, for the leg towards +Z (`side` 1) or -Z (-1).
 */
export function archFootline(part: LandformPart, side: 1 | -1): Array<readonly [number, number]> {
  const points: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 60; i++) {
    // The foot at t = 0 lies towards +Z, the one at t = 1 towards -Z.
    const t = side > 0 ? (i / 60) * 0.2 : 1 - (i / 60) * 0.2;
    for (let j = 0; j < 66; j++) {
      const [x, y, z] = archPoint(part.radius, part.height, part.seed, t, j / 66);
      if (Math.abs(y) <= 0.7) points.push([x, z]);
    }
  }
  return points;
}

/** One solid piece of a landform, placed relative to its centre. */
export interface LandformPart {
  readonly shape: 'stack' | 'arch';
  readonly dx: number;
  readonly dz: number;
  /** Stack radius, or half the arch's span. */
  readonly radius: number;
  readonly height: number;
  readonly seed: number;
}

export function landformParts(form: Landform): LandformPart[] {
  if (form.kind === 'arch') {
    const span = lerp(10, 15, hash(form.seed, 815));
    return [
      { shape: 'arch', dx: 0, dz: 0, radius: span, height: lerp(13, 19, hash(form.seed, 816)), seed: form.seed },
      { shape: 'stack', dx: 7, dz: -span - 17, radius: 3.2, height: 8, seed: form.seed + 5 },
    ];
  }
  const count = 2 + Math.floor(hash(form.seed, 817) * 3);
  return Array.from({ length: count }, (_, i): LandformPart => {
    const size = i === 0 ? 1 : lerp(0.3, 0.62, hash(form.seed * 7 + i, 818));
    return {
      shape: 'stack',
      dx: i === 0 ? 0 : (hash(form.seed * 7 + i, 819) - 0.5) * 34,
      dz: i === 0 ? 0 : (i % 2 ? 1 : -1) * (9 + i * 7),
      radius: 7.5 * size + 0.8,
      height: lerp(15, 27, hash(form.seed, 820)) * size,
      seed: form.seed * 3 + i,
    };
  });
}

/** Geometry in chunk-local space (`z = -(s - s0)`), ready for the terrain material. */
export function landformGeometry(form: Landform, s0: number): THREE.BufferGeometry {
  const shell: Shell = { position: [], splat: [], index: [] };
  const x = lateralX(form.s, form.u);
  const z = -(form.s - s0);
  for (const part of landformParts(form)) {
    if (part.shape === 'arch') arch(shell, x + part.dx, z + part.dz, part.radius, part.height, part.seed);
    else stack(shell, x + part.dx, z + part.dz, part.radius, part.height, part.seed);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(shell.position, 3));
  geometry.setIndex(shell.index);
  geometry.computeVertexNormals();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const splat = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    // Turf holds only on high, flat tops.
    const turf = smoothstep(0.72, 0.9, normal.getY(i)) * smoothstep(7, 11, position.getY(i));
    splat.set([1 - turf, 0, 0.7, 1], i * 4);
  }
  geometry.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
  geometry.computeBoundingSphere();
  return geometry;
}
