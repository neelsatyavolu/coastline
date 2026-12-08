/**
 * What stands round the circuit: tyre walls topped with a catch fence along
 * every wall line, the start/finish line and grid boxes, grandstands beside the
 * main straight, and the gantry with its five start lights.
 */
import * as THREE from 'three';
import { randomStream } from '../core/noise';
import { LIGHTS } from './race';
import { headingAt, pointAt, sampleAt, type Track } from './track';
import { gridSlot } from './field';

const WALL_HEIGHT = 1.1;
const FENCE_HEIGHT = 3.2;

/** An upright band along the track at offsets `at(i)`, from `low` to `high` above the track. */
function band(track: Track, at: (i: number) => number, low: number, high: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const spacing = track.length / track.count;
  for (let k = 0; k <= track.count; k++) {
    const i = k % track.count;
    const h = track.heading[i]!;
    const u = at(i);
    const x = track.x[i]! + Math.cos(h) * u;
    const z = track.z[i]! + Math.sin(h) * u;
    positions.push(x, track.y[i]! + low, z, x, track.y[i]! + high, z);
    uvs.push((k * spacing) / 2, 0, (k * spacing) / 2, 1);
    if (k < track.count) {
      const a = k * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Red and white bands, like painted tyre stacks, as a small repeating texture. */
function stripes(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 8;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#d9d6cf';
  g.fillRect(0, 0, 64, 8);
  g.fillStyle = '#b8231c';
  g.fillRect(0, 0, 32, 8);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function walls(track: Track): THREE.Group {
  const group = new THREE.Group();
  const tyres = new THREE.MeshStandardMaterial({ map: stripes(), roughness: 0.85, side: THREE.DoubleSide });
  const fence = new THREE.MeshStandardMaterial({
    color: 0x55606a, roughness: 0.6, metalness: 0.4, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false,
  });
  for (const side of [1, -1] as const) {
    const at = (i: number): number => side * (side > 0 ? track.wallRight[i]! : track.wallLeft[i]!);
    const wall = new THREE.Mesh(band(track, at, -0.3, WALL_HEIGHT), tyres);
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall, new THREE.Mesh(band(track, at, WALL_HEIGHT, FENCE_HEIGHT), fence));
  }
  return group;
}

/** Paint flat on the track: a box `along` by `across` at distance `s`, `u` across. */
function decal(track: Track, s: number, u: number, along: number, across: number, material: THREE.Material): THREE.Mesh {
  const p = pointAt(track, s, u);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(across, along).rotateX(-Math.PI / 2), material);
  mesh.position.set(p.x, sampleAt(track, track.y, s) + 0.045, p.z);
  mesh.rotation.y = -headingAt(track, s);
  return mesh;
}

function chequer(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 16;
  const g = canvas.getContext('2d')!;
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#f2f2ee';
      g.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function lines(track: Track, slots: number): THREE.Group {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4 });
  const finish = new THREE.MeshStandardMaterial({ map: chequer(), roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4 });
  group.add(decal(track, 0, 0, 1.2, track.halfWidth * 2, finish));
  for (let slot = 0; slot < slots; slot++) {
    const { s, u } = gridSlot(track, slot);
    // A bracket: the front line and two short sides, the car's nose just behind the front.
    group.add(decal(track, s + 2.4, u, 0.25, 2.6, paint));
    group.add(decal(track, s + 1.4, u - 1.3, 2, 0.2, paint));
    group.add(decal(track, s + 1.4, u + 1.3, 2, 0.2, paint));
  }
  return group;
}

const SHIRTS = [0x9c2a22, 0x2c4a73, 0xd9d6cf, 0xc9a640, 0x3d5e45, 0x2a2a2c, 0x4a4f57, 0x8a7a66, 0xb8b2a6, 0x5a3f52];

/** Spectators on the steps, most seats taken, as one instanced mesh. */
function crowd(length: number): THREE.InstancedMesh {
  const random = randomStream(Math.round(length * 7));
  const geometry = new THREE.BoxGeometry(0.4, 0.8, 0.3);
  geometry.translate(0, 0.4, 0);
  const seats: Array<[number, number, number]> = [];
  for (let row = 0; row < 9; row++) {
    for (let x = -length / 2 + 0.5; x < length / 2 - 0.3; x += 0.62) {
      if (random() < 0.7) seats.push([x + (random() - 0.5) * 0.12, 1.2 + row * 0.62, row * 1.0 + 0.1]);
    }
  }
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.8 }), seats.length);
  const place = new THREE.Object3D();
  const colour = new THREE.Color();
  seats.forEach(([x, y, z], n) => {
    place.position.set(x, y, z);
    place.scale.setScalar(0.85 + random() * 0.3);
    place.updateMatrix();
    mesh.setMatrixAt(n, place.matrix);
    mesh.setColorAt(n, colour.setHex(SHIRTS[Math.floor(random() * SHIRTS.length)]!));
  });
  mesh.receiveShadow = true;
  return mesh;
}

/** A covered stand facing the track: its back to `outward`, seats rising away from the track. */
function grandstand(length: number): THREE.Group {
  const group = new THREE.Group();
  const concrete = new THREE.MeshStandardMaterial({ color: 0x9c9a94, roughness: 0.9 });
  const seats = [0x2b5fa8, 0xd8d4c8, 0xb8231c];
  for (let row = 0; row < 9; row++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(length, 0.6, 1.1), row % 3 === 2
      ? new THREE.MeshStandardMaterial({ color: seats[row % seats.length]!, roughness: 0.7 })
      : concrete);
    step.position.set(0, 0.6 + row * 0.62, row * 1.0);
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);
  }
  group.add(crowd(length));
  const roof = new THREE.Mesh(new THREE.BoxGeometry(length + 2, 0.3, 11), new THREE.MeshStandardMaterial({ color: 0xe8e6e0, roughness: 0.6 }));
  roof.position.set(0, 9.2, 4);
  roof.castShadow = true;
  group.add(roof);
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b7078, roughness: 0.5, metalness: 0.6 });
  for (let x = -length / 2; x <= length / 2; x += length / 6) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 9.2, 0.3), steel);
    post.position.set(x, 4.6, 9.2);
    group.add(post);
  }
  return group;
}

export interface StartLights {
  readonly group: THREE.Group;
  /** Lights `on` of the five red pairs; `go` turns them all off. */
  set(on: number): void;
}

/** The gantry over the line with its five pairs of red lights. */
function startLights(track: Track): StartLights {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.5, metalness: 0.5 });
  const span = track.halfWidth * 2 + 4;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 1.3, 0.6), steel);
  beam.position.y = 7;
  beam.castShadow = true;
  group.add(beam);
  for (const x of [-span / 2, span / 2]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7.6, 0.5), steel);
    leg.position.set(x, 3.8, 0);
    group.add(leg);
  }
  const off = new THREE.MeshStandardMaterial({ color: 0x220806, roughness: 0.3 });
  const red = new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2010, emissiveIntensity: 6, roughness: 0.3 });
  const bulbs: THREE.Mesh[][] = [];
  for (let k = 0; k < LIGHTS; k++) {
    const pair: THREE.Mesh[] = [];
    for (const y of [6.75, 7.25]) {
      const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), off);
      // Facing the grid, which is behind the line (+ along the way back).
      bulb.position.set((k - (LIGHTS - 1) / 2) * 0.9, y, 0.31);
      group.add(bulb);
      pair.push(bulb);
    }
    bulbs.push(pair);
  }
  const p = pointAt(track, 0, 0);
  group.position.set(p.x, sampleAt(track, track.y, 0), p.z);
  group.rotation.y = -headingAt(track, 0);
  return {
    group,
    set(on) {
      bulbs.forEach((pair, k) => pair.forEach((bulb) => { bulb.material = k < on ? red : off; }));
    },
  };
}

export interface Scenery {
  readonly group: THREE.Group;
  readonly lights: StartLights;
}

export function createScenery(track: Track, slots: number): Scenery {
  const group = new THREE.Group();
  group.name = 'scenery';
  group.add(walls(track), lines(track, slots));
  // Stands outside the left wall of the main straight, either side of the line.
  for (const s of [track.length - 120, track.length - 45, 30, 105]) {
    const stand = grandstand(60);
    const u = -(sampleAt(track, track.wallLeft, s) + 4);
    const p = pointAt(track, s, u);
    stand.position.set(p.x, sampleAt(track, track.y, s) - 0.3, p.z);
    // Its local +z (away from the seats' front) points away from the track, to the left.
    stand.rotation.y = -headingAt(track, s) - Math.PI / 2;
    group.add(stand);
  }
  const lights = startLights(track);
  group.add(lights.group);
  return { group, lights };
}
