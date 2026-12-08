/**
 * What is built round the circuit: the pit building and race control tower
 * beside the main straight, a footbridge over the track, advertising boards
 * along the walls, braking boards before the slow corners and marshal posts.
 * The sponsors are made up.
 */
import * as THREE from 'three';
import { headingAt, pointAt, sampleAt, type Track } from './track';
import type { Clearing } from './trees';

const SPONSORS: ReadonlyArray<readonly [text: string, back: string, fore: string]> = [
  ['PUNTA BRAVA', '#14304a', '#f2f2ee'],
  ['VELOX TYRES', '#f2c230', '#141414'],
  ['MARE OIL', '#c8201a', '#f2f2ee'],
  ['SOLA ENERGY', '#f2f2ee', '#1d4f91'],
  ['ALTO WATCHES', '#141414', '#d9b35a'],
  ['FERRO', '#1e7a4c', '#f2f2ee'],
  ['COASTLINE', '#0b6e8a', '#f2f2ee'],
];

/** A board's face: `text` centred on `back`, as a texture. */
export function signTexture(text: string, back: string, fore: string, width = 512, height = 128): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  g.fillStyle = back;
  g.fillRect(0, 0, width, height);
  g.fillStyle = fore;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = height * 0.62;
  g.font = `700 ${size}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`;
  while (g.measureText(text).width > width * 0.9 && size > 10) {
    size -= 2;
    g.font = `700 ${size}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`;
  }
  g.fillText(text, width / 2, height / 2 + size * 0.04);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Puts `object` at `s`, `u` across, its local -z along the way of racing and +x to the right. */
function placeAt(track: Track, object: THREE.Object3D, s: number, u: number, lift = 0): THREE.Object3D {
  const p = pointAt(track, s, u);
  object.position.set(p.x, sampleAt(track, track.y, s) + lift, p.z);
  object.rotation.y = -headingAt(track, s);
  return object;
}

const box = (w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/** The pit building: garages at track level facing the straight, offices and a terrace above. */
function pitBuilding(length: number): THREE.Group {
  const group = new THREE.Group();
  const wall = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23272c, roughness: 0.5 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b2a36, roughness: 0.1, metalness: 0.6 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x7c838c, roughness: 0.4, metalness: 0.6 });
  // Local -x faces the track.
  group.add(box(14, 5, length, wall, 7));
  const bays = Math.floor(length / 7);
  for (let k = 0; k < bays; k++) {
    const z = -length / 2 + 3.5 + k * 7;
    group.add(box(0.2, 4, 5.6, k % 3 === 0 ? dark : new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.6 }), -0.05, 0, z));
  }
  group.add(box(12, 4, length, glass, 8, 5));
  group.add(box(16, 0.4, length + 2, steel, 7, 9));
  return group;
}

function controlTower(): THREE.Group {
  const group = new THREE.Group();
  const concrete = new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b2a36, roughness: 0.08, metalness: 0.7 });
  group.add(box(9, 18, 9, concrete));
  group.add(box(13, 5, 13, glass, 0, 18));
  group.add(box(14, 0.6, 14, concrete, 0, 23));
  return group;
}

/** A footbridge over the track with a sponsor's name along both faces. */
function footbridge(track: Track, span: number): THREE.Group {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.5, metalness: 0.5 });
  const [text, back, fore] = SPONSORS[0]!;
  const face = new THREE.MeshStandardMaterial({ map: signTexture(text, back, fore, 1024, 96), roughness: 0.6 });
  group.add(box(span, 2.4, 3, steel, 0, 6.2));
  for (const z of [-1.52, 1.52]) {
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(span - 4, 2), face);
    banner.position.set(0, 7.4, z);
    if (z < 0) banner.rotation.y = Math.PI;
    group.add(banner);
  }
  for (const x of [-span / 2 + 1, span / 2 - 1]) {
    group.add(box(2.5, 6.2, 3.5, steel, x, 0));
    group.add(box(2.5, 9, 2.5, steel, x + Math.sign(x) * 2.6, 0));
  }
  void track;
  return group;
}

/** A row of advertising boards just behind a wall. */
function boards(track: Track, from: number, to: number, side: 1 | -1, group: THREE.Group): void {
  const legs = new THREE.MeshStandardMaterial({ color: 0x55606a, roughness: 0.6, metalness: 0.4 });
  const faces = SPONSORS.map(([text, back, fore]) => new THREE.MeshStandardMaterial({ map: signTexture(text, back, fore), roughness: 0.6 }));
  let k = Math.floor(from / 37);
  for (let s = from; s < to; s += 12, k++) {
    const wall = sampleAt(track, side > 0 ? track.wallRight : track.wallLeft, s);
    const board = new THREE.Group();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(11, 2.4), faces[k % faces.length]!);
    face.position.y = 2.6;
    // Facing the track.
    face.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    face.castShadow = true;
    board.add(face, box(0.15, 1.4, 0.15, legs, 0, 0, -4), box(0.15, 1.4, 0.15, legs, 0, 0, 4));
    group.add(placeAt(track, board, s, side * (wall + 1.2)));
  }
}

/** Boards counting down the metres to a braking point, on the outside of the corner. */
function brakingBoards(track: Track, corner: number, side: 1 | -1, group: THREE.Group): void {
  const legs = new THREE.MeshStandardMaterial({ color: 0xdedbd2, roughness: 0.6 });
  for (const metres of [150, 100, 50]) {
    const face = new THREE.MeshStandardMaterial({ map: signTexture(String(metres), '#f2f2ee', '#141414', 256, 256), roughness: 0.6 });
    const board = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), face);
    plate.position.y = 1.9;
    // Facing the cars as they come.
    plate.rotation.y = 0;
    plate.position.z = 0.06;
    board.add(plate, box(0.12, 1.1, 0.12, legs, 0, 0, 0));
    const s = corner - metres;
    group.add(placeAt(track, board, s, side * (track.halfWidth + 3.2)));
  }
}

/** A marshal's post: a small hut with an orange roof behind the wall. */
function marshalPost(): THREE.Group {
  const group = new THREE.Group();
  group.add(box(2.4, 2.2, 2.4, new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.8 })));
  group.add(box(2.8, 0.25, 2.8, new THREE.MeshStandardMaterial({ color: 0xe87a1c, roughness: 0.6 }), 0, 2.2));
  return group;
}

/** Where the corners start: sharp bends after a long run of gentle track. */
export function brakingPoints(track: Track): Array<{ s: number; side: 1 | -1 }> {
  const spacing = track.length / track.count;
  const out: Array<{ s: number; side: 1 | -1 }> = [];
  let calm = 0;
  for (let i = 0; i < track.count; i++) {
    const k = track.curvature[i]!;
    if (Math.abs(k) > 1 / 40 && calm * spacing > 160) out.push({ s: i * spacing, side: k > 0 ? -1 : 1 });
    calm = Math.abs(k) < 1 / 200 ? calm + 1 : 0;
  }
  return out;
}

export interface Buildings {
  readonly group: THREE.Group;
  /** Ground the trees should leave clear. */
  readonly clearings: readonly Clearing[];
}

export function createBuildings(track: Track): Buildings {
  const group = new THREE.Group();
  group.name = 'buildings';
  const clearings: Clearing[] = [];
  const keep = (s: number, u: number, radius: number): void => {
    const p = pointAt(track, s, u);
    clearings.push({ x: p.x, z: p.z, radius });
  };

  // The pit building on the infield side of the main straight, the tower at its end.
  const pitLength = 196;
  const pitMiddle = track.length - 70;
  const pitU = sampleAt(track, track.wallRight, pitMiddle) + 7;
  const pit = pitBuilding(pitLength);
  placeAt(track, pit, pitMiddle, pitU);
  // Its length runs along the track: local z along the way back, x out to the right.
  group.add(pit);
  for (let s = pitMiddle - pitLength / 2; s <= pitMiddle + pitLength / 2; s += 40) keep(s, pitU + 8, 30);
  const tower = controlTower();
  placeAt(track, tower, pitMiddle + pitLength / 2 + 14, pitU + 6);
  group.add(tower);
  keep(pitMiddle + pitLength / 2 + 14, pitU + 6, 24);

  const bridgeAt = 260;
  const span = 2 * Math.max(sampleAt(track, track.wallRight, bridgeAt), sampleAt(track, track.wallLeft, bridgeAt)) + 6;
  group.add(placeAt(track, footbridge(track, span), bridgeAt, 0));

  // Advertising along the straights, on the outside walls.
  boards(track, 180, 470, -1, group);
  boards(track, 1500, 1700, -1, group);
  boards(track, track.length - 520, track.length - 260, -1, group);
  boards(track, 380, 470, 1, group);

  for (const { s, side } of brakingPoints(track)) brakingBoards(track, s, side, group);

  const spacing = track.length / track.count;
  for (let s = 200; s < track.length - 200; s += 420) {
    const i = Math.floor(s / spacing);
    const side: 1 | -1 = track.curvature[i]! > 0 ? -1 : 1;
    const wall = side > 0 ? track.wallRight[i]! : track.wallLeft[i]!;
    group.add(placeAt(track, marshalPost(), s, side * (wall + 4)));
    keep(s, side * (wall + 4), 8);
  }

  // The grandstands are along the left of the straight either side of the line.
  for (const s of [track.length - 120, track.length - 45, 30, 105]) keep(s, -(sampleAt(track, track.wallLeft, s) + 12), 40);
  return { group, clearings };
}
