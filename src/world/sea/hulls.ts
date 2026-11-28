/** Small procedural models of the boats and buoys, painted by vertex colour. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { randomStream } from '../../core/noise';

type Point = readonly [number, number, number];

/** Paints a geometry and records how much it glows on its own. */
function paint(source: THREE.BufferGeometry, colour: THREE.ColorRepresentation, glow = 0): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source;
  geometry.deleteAttribute('uv');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const c = new THREE.Color(colour);
  const count = geometry.getAttribute('position').count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colours.set([c.r, c.g, c.b], i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(count).fill(glow), 1));
  return geometry;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, colour: THREE.ColorRepresentation, glow = 0) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), colour, glow);

const rounded = (
  w: number, h: number, d: number, x: number, y: number, z: number, colour: THREE.ColorRepresentation, radius: number,
) => paint(new RoundedBoxGeometry(w, h, d, 1, radius).translate(x, y, z), colour);

/** A thin pole from one point to another. */
function spar(from: Point, to: Point, radius: number, colour: THREE.ColorRepresentation): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const geometry = new THREE.CylinderGeometry(radius * 0.7, radius, a.distanceTo(b), 5, 1, true);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(THREE.Object3D.DEFAULT_UP, b.clone().sub(a).normalize()));
  const middle = a.add(b).multiplyScalar(0.5);
  return paint(geometry.translate(middle.x, middle.y, middle.z), colour);
}

function triangles(points: readonly Point[], colour: THREE.ColorRepresentation, glow = 0): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  return paint(geometry, colour, glow);
}

interface HullSpec {
  readonly length: number;
  readonly beam: number;
  readonly freeboard: number;
  /** Width of the stern relative to the widest point. */
  readonly stern: number;
  /** How abruptly the bow closes; higher is blunter. */
  readonly fullness: number;
  readonly topsides: THREE.ColorRepresentation;
  readonly bottom: THREE.ColorRepresentation;
  readonly deck: THREE.ColorRepresentation;
  readonly trim: THREE.ColorRepresentation;
}

/** Half a cross-section from the deck edge down to the keel: share of the width and of the freeboard. */
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  [1.025, 1], [1.02, 0.9], [0.995, 0.86], [0.985, 0.66], [0.97, 0.5], [0.955, 0.39],
  [0.87, -0.05], [0.7, -0.34], [0.42, -0.5], [0, -0.58],
];
const STATIONS = 17;

/**
 * A lofted hull pointing down -Z, floating with its waterline at y = 0. Each
 * band of paint is its own smooth strip, so colours meet in a crisp line.
 */
function hull(spec: HullSpec): THREE.BufferGeometry[] {
  const keel = spec.freeboard * PROFILE[PROFILE.length - 1]![1];
  const section = (i: number): Point[] => {
    const t = i / STATIONS;
    const z = spec.length * (0.5 - t);
    const rise = Math.asin(Math.pow(spec.stern, spec.fullness)) / Math.PI;
    const half = (spec.beam / 2) * Math.pow(Math.max(0, Math.sin(Math.PI * (rise + (1 - rise) * t))), 1 / spec.fullness);
    const sheer = spec.freeboard * (1 + 0.35 * t * t);
    const side = PROFILE.map(([wide, high]): Point => {
      const y = high >= 0 ? high * sheer : high * spec.freeboard;
      // The bow flares: hollow near the water, full at the rail.
      const flare = Math.pow(Math.min(1, wide), 1 + 3 * t * t * t * (1 - Math.max(0, high)));
      // A raked stem: the deck reaches farther forward than the keel.
      const rake = spec.length * 0.1 * Math.pow(t, 6);
      return [half * (wide > 1 ? wide : flare), y, z + rake * (1 - (y - keel) / (sheer - keel)) - rake * 0.3];
    });
    return [...side.map(([x, y, at]): Point => [-x, y, at]), ...side.slice(0, -1).reverse()];
  };
  const sections = Array.from({ length: STATIONS + 1 }, (_, i) => section(i));
  const around = sections[0]!.length;
  const strip = (from: number, to: number, colour: THREE.ColorRepresentation): THREE.BufferGeometry => {
    const columns = to - from + 1;
    const points = sections.flatMap((ring) => Array.from({ length: columns }, (_, k) => ring[(from + k) % around]!));
    const index: number[] = [];
    for (let i = 0; i < STATIONS; i++) {
      for (let k = 0; k + 1 < columns; k++) {
        const a = i * columns + k;
        index.push(a, a + 1, a + columns, a + 1, a + columns + 1, a + columns);
      }
    }
    const geometry = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return paint(geometry, colour);
  };
  const last = around - 1;
  const stern = sections[0]!;
  return [
    // A rubbing strake, topsides, a pale boot stripe, then the dark bottom.
    strip(0, 2, spec.trim), strip(2, 4, spec.topsides), strip(4, 5, 0xd8d2c2), strip(5, last - 5, spec.bottom),
    strip(last - 5, last - 4, 0xd8d2c2), strip(last - 4, last - 2, spec.topsides), strip(last - 2, last, spec.trim),
    strip(last, around, spec.deck),
    triangles(Array.from({ length: around - 2 }, (_, i) => [stern[0]!, stern[i + 1]!, stern[i + 2]!]).flat(), spec.topsides),
  ];
}

/** A cambered triangular sail between its three corners. */
function sail(tack: Point, head: Point, clew: Point, belly: number): THREE.BufferGeometry[] {
  const rows = 8;
  const across = 5;
  const at = (i: number, j: number): Point => {
    const v = i / rows;
    const u = j / across;
    const mix = (a: number, b: number): number => a + (b - a) * v;
    const luff = tack.map((value, k) => mix(value, head[k]!));
    const leech = clew.map((value, k) => mix(value, head[k]!));
    const camber = belly * Math.sin(Math.PI * u) * (1 - v) * (0.6 + v);
    return [
      luff[0]! + (leech[0]! - luff[0]!) * u - camber,
      luff[1]! + (leech[1]! - luff[1]!) * u,
      luff[2]! + (leech[2]! - luff[2]!) * u,
    ];
  };
  // Panels of two cloths, so the seams show.
  return [0, 1].map((cloth) => {
    const points: Point[] = [];
    for (let i = cloth; i < rows; i += 2) {
      for (let j = 0; j < across; j++) {
        points.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
      }
    }
    // Backlit canvas: warm, with only a little light of its own.
    return triangles(points, cloth ? 0xd5bb94 : 0xdac09a, 0.09);
  });
}

const merged = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const geometry = mergeGeometries(parts);
  if (!geometry) throw new Error('Could not assemble a boat model');
  return geometry;
};

export function yachtGeometry(): THREE.BufferGeometry {
  return merged([
    ...hull({ length: 13, beam: 3.9, freeboard: 1.45, stern: 0.6, fullness: 1.35,
      topsides: 0xcfccc2, bottom: 0x0d1b2c, deck: 0x8d7452, trim: 0x6b4a2a }),
    rounded(2.2, 0.62, 4.2, 0, 1.75, 1.2, 0xc4c1b8, 0.28),
    rounded(2.23, 0.17, 2.9, 0, 1.82, 1.1, 0x1d2a31, 0.07),
    // Cockpit coaming, a hand at the helm, and guard rails fore and aft.
    rounded(1.7, 0.3, 1.7, 0, 1.55, 4.7, 0x6b4a2a, 0.1),
    paint(new THREE.CapsuleGeometry(0.2, 0.42, 3, 8).scale(1.25, 1, 0.85).translate(0.35, 2.05, 4.9), 0xb23a2a),
    paint(new THREE.SphereGeometry(0.15, 10, 8).translate(0.35, 2.62, 4.9), 0xc58c6a),
    ...[-1, 1].flatMap((side) => [
      spar([side * 1.12, 1.5, 6.4], [side * 1.12, 2.35, 6.4], 0.035, 0xb9bec2),
      spar([side * 1.85, 1.6, 1.2], [side * 1.85, 2.45, 1.2], 0.035, 0xb9bec2),
      spar([side * 1.12, 2.35, 6.4], [side * 1.85, 2.45, 1.2], 0.018, 0xb9bec2),
      spar([side * 1.85, 2.45, 1.2], [0, 2.75, -6.2], 0.018, 0xb9bec2),
      spar([0, 1.9, -6.2], [0, 2.75, -6.2], 0.03, 0xb9bec2),
    ]),
    spar([0, 1.2, -0.9], [0, 18.4, -0.9], 0.13, 0xb9bec2),
    spar([0, 2.6, -0.9], [-0.35, 2.55, 4.9], 0.09, 0x8c9094),
    ...sail([-0.05, 2.75, -0.85], [-0.05, 18, -0.9], [-0.4, 2.75, 4.8], 0.9),
    ...sail([0, 1.95, -6.2], [0, 15.4, -1.1], [-0.75, 2.4, -0.2], 0.75),
  ]);
}

export function trawlerGeometry(): THREE.BufferGeometry {
  return merged([
    ...hull({ length: 19, beam: 6, freeboard: 1.9, stern: 0.82, fullness: 2.1,
      topsides: 0x1c4a66, bottom: 0x57221a, deck: 0x6d6a62, trim: 0xc9c5ba }),
    rounded(3.8, 2.6, 4.6, 0, 3.4, -2.2, 0xdcd8cc, 0.55),
    rounded(3.2, 0.9, 3.4, 0, 5.1, -2.4, 0xc9c5ba, 0.35),
    box(3.86, 0.65, 4.66, 0, 3.95, -2.2, 0x1d2a31),
    spar([0, 2, 1.2], [0, 10.5, 1.2], 0.17, 0xc65a22),
    spar([-1.5, 2.2, 1.6], [-7.2, 8.6, 1.6], 0.1, 0x55504a),
    spar([1.5, 2.2, 1.6], [7.2, 8.6, 1.6], 0.1, 0x55504a),
    spar([0, 10.4, 1.2], [0, 3.4, 8.6], 0.05, 0x55504a),
    // Mullions, a funnel, rails, fenders and the heaped net on its drum.
    ...[-1.2, 0, 1.2].map((x) => box(0.12, 0.7, 4.7, x, 3.95, -2.2, 0xdcd8cc)),
    ...[-3.4, -2.2, -1].map((z) => box(3.9, 0.7, 0.12, 0, 3.95, z, 0xdcd8cc)),
    paint(new THREE.CylinderGeometry(0.32, 0.4, 1.5, 10).translate(0.9, 5.9, -0.9), 0x8d2f1f),
    ...[-1, 1].flatMap((side) => [
      spar([side * 2.7, 2.9, -3], [side * 2.55, 2.75, 7.6], 0.05, 0xdcd8cc),
      ...[-3, 0, 2.5, 5, 7.6].map((z) => spar([side * 2.65, 1.8, z], [side * 2.65, 2.9 - (z + 3) * 0.014, z], 0.04, 0xdcd8cc)),
      paint(new THREE.TorusGeometry(0.34, 0.1, 6, 12).rotateY(Math.PI / 2).translate(side * 1.98, 3.0, -1.1), 0xd8551f),
      paint(new THREE.SphereGeometry(0.36, 8, 6).translate(side * 3, 1.2, 2.6), 0xd8551f),
    ]),
    paint(new THREE.CylinderGeometry(0.75, 0.75, 2.9, 12).rotateZ(Math.PI / 2).translate(0, 3.0, 6.2), 0x31584c),
    paint(new THREE.IcosahedronGeometry(1.2, 1).scale(1.3, 0.5, 1).translate(0, 2.2, 4.4), 0x4a4a32),
    box(0.3, 0.3, 0.3, 0, 10.7, 1.2, 0xfff1c4, 2.5),
  ]);
}

export function freighterGeometry(): THREE.BufferGeometry {
  const random = randomStream(9041);
  const paints = [0x8d2f1f, 0x1d4e73, 0xb4682a, 0x2f6153, 0x9a9d9a, 0x5a2230, 0xc3a13c, 0x27384a];
  const containers: THREE.BufferGeometry[] = [];
  for (let bay = 0; bay < 12; bay++) {
    const z = -72 + bay * 11.2;
    const tall = 2 + Math.floor(random() * 4);
    for (let column = 0; column < 6; column++) {
      for (let tier = 0; tier < tall - (random() < 0.3 ? 1 : 0); tier++) {
        containers.push(box(4.5, 2.7, 10.4, -11.75 + column * 4.7, 12.4 + tier * 2.8, z,
          paints[Math.floor(random() * paints.length)]!));
      }
    }
  }
  return merged([
    ...hull({ length: 196, beam: 31, freeboard: 11, stern: 0.88, fullness: 3.2,
      topsides: 0x181c22, bottom: 0x6e2318, deck: 0x4b3a34, trim: 0x2a2e35 }),
    ...containers,
    box(24, 19, 11, 0, 20.5, 76, 0xd9d7cf),
    box(33, 3, 7, 0, 31.4, 74.5, 0xd9d7cf),
    box(33.2, 1.3, 7.2, 0, 31.6, 74.5, 0x17232b),
    box(6, 11, 5, 0, 34.5, 79, 0x8d2f1f),
    box(6.2, 1.6, 5.2, 0, 40.6, 79, 0x15181c),
    spar([0, 12, -90], [0, 24, -90], 0.5, 0xbfc2c0),
    spar([0, 32, 72], [0, 43, 72], 0.4, 0xbfc2c0),
  ]);
}

/** A channel marker: float, lattice tower and lamp. Odd and even differ by tint. */
export function buoyGeometry(): THREE.BufferGeometry {
  const legs = [0, 1, 2, 3].map((i) => {
    const angle = (i * Math.PI) / 2;
    return spar([Math.cos(angle) * 0.9, 0.8, Math.sin(angle) * 0.9], [Math.cos(angle) * 0.25, 3.5, Math.sin(angle) * 0.25], 0.08, 0xc23a1c);
  });
  return merged([
    paint(new THREE.CylinderGeometry(1.25, 0.95, 1.5, 12).translate(0, 0.25, 0), 0xc23a1c),
    paint(new THREE.CylinderGeometry(1.27, 1.27, 0.22, 12).translate(0, 0.95, 0), 0xe5e0d3),
    ...legs,
    paint(new THREE.CylinderGeometry(0.5, 0.5, 0.75, 8).translate(0, 2.35, 0), 0xe5e0d3),
    paint(new THREE.ConeGeometry(0.45, 0.5, 8).translate(0, 4.15, 0), 0xc23a1c),
    paint(new THREE.SphereGeometry(0.2, 8, 6).translate(0, 3.7, 0), 0xffd27a, 5),
  ]);
}
