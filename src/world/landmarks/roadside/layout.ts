/** Turns the roadside schedule into instance transforms for one chunk. */
import * as THREE from 'three';
import { randomStream } from '../../../core/noise';
import { CHUNK_LENGTH } from '../../chunkTypes';
import { extraWidth, narrow, sceneX } from '../../lanes';
import { roadGrade, roadHeading, roadSlopeX, roadSurfaceOffset, roadY } from '../../road';
import { sitesBetween } from '../../sites';
import { sunVisibility, type SunDirection } from '../../sunShadow';
import { createMeshGround } from '../../terrainMesh';
import { SHOULDER, cutHeight, onBridge } from '../../terrain';
import { inTunnel } from '../../tunnels';
import { drivewayFor } from '../placement';
import { FENCE_LENGTH, FENCE_U, fenceBetween, grazersIn } from './pasture';
import {
  POLE_U, WALL_LENGTH, nextPole, polesBetween, railedAt, signsBetween, stoneWallAt, type Sign,
} from './schedule';
import { faceKey, type SignAtlas } from './signAtlas';

export type PoolName =
  | 'wallA' | 'wallB' | 'mailbox' | 'sign' | 'post' | 'stud' | 'pebble' | 'fence' | 'callBox' | 'cow' | 'horse' | 'sheep';

export interface Item {
  readonly pool: PoolName;
  /** Relative to the chunk's start. */
  readonly matrix: THREE.Matrix4;
  /** Per-instance attribute values. */
  readonly data: readonly number[];
  readonly colour?: THREE.Color;
}

export interface ChunkRoadside {
  readonly items: readonly Item[];
  /** Pairs of wire ends, relative to the chunk's start. */
  readonly wires: ReadonlyArray<readonly [THREE.Vector3, THREE.Vector3]>;
}

const AMBER = new THREE.Color(1, 0.55, 0.05);
const WHITE = new THREE.Color(0.85, 0.86, 0.82);
/** Offsets outside the real edge line, on the narrow road, of the edge studs and verge gravel. */
const STUD_U = 4.12;
const GRAVEL_U = 4.55;
const STONES = [0x8f8374, 0x6c6157, 0xa89a85, 0x5a534d].map((hex) => new THREE.Color(hex));

const euler = new THREE.Euler();
const quaternion = new THREE.Quaternion();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();

function compose(
  x: number, y: number, z: number, yaw: number, size: readonly [number, number, number] = [1, 1, 1], pitch = 0, roll = 0,
): THREE.Matrix4 {
  quaternion.setFromEuler(euler.set(pitch, yaw, roll, 'YXZ'));
  return new THREE.Matrix4().compose(position.set(x, y, z), quaternion, scale.set(...size));
}

const deck = (s: number, u: number): number => roadY(s) + roadSurfaceOffset(s, u);

function walls(s0: number, sun: SunDirection, out: Item[]): void {
  // One sun sample covers eight segments.
  const sampled = new Map<number, number>();
  const litNear = (group: number): number => {
    let lit = sampled.get(group);
    if (lit === undefined) {
      const s = s0 + (group * 8 + 4) * WALL_LENGTH;
      sampled.set(group, (lit = sunVisibility(sceneX(s, 7.2), deck(s, 7.2) + 0.8, -s, sun)));
    }
    return lit;
  };
  for (let i = 0; i < CHUNK_LENGTH / WALL_LENGTH; i++) {
    const s = s0 + (i + 0.5) * WALL_LENGTH;
    if (!stoneWallAt(s)) continue;
    const stretch = Math.hypot(1, roadSlopeX(s), roadGrade(s));
    // A square pier finishes each end of a run.
    for (const end of [-1, 1]) {
      if (stoneWallAt(s + end * WALL_LENGTH)) continue;
      const at = s + end * (WALL_LENGTH / 2 + 0.1);
      out.push({
        pool: 'wallA',
        matrix: compose(sceneX(at, 7.28), deck(at, 7.2), -(at - s0), -roadHeading(at), [1.4, 1.28, 0.19]),
        data: [litNear(Math.floor(i / 8))],
      });
    }
    out.push({
      pool: i % 2 ? 'wallA' : 'wallB',
      matrix: compose(sceneX(s, 7.2), deck(s, 7.2), -(s - s0), -roadHeading(s), [1, 1, stretch], Math.atan(roadGrade(s))),
      data: [litNear(Math.floor(i / 8))],
    });
  }
}

function signs(s0: number, atlas: SignAtlas, out: Item[]): void {
  const post = (sign: Sign, side: number, top: number, yaw: number): void => {
    const x = sceneX(sign.s, sign.u) + Math.cos(yaw) * side - Math.sin(yaw) * 0.07;
    const z = -(sign.s - s0) - Math.sin(yaw) * side - Math.cos(yaw) * 0.07;
    const foot = deck(sign.s, sign.u) - 0.9;
    out.push({ pool: 'post', matrix: compose(x, foot, z, yaw, [1, top + 0.9, 1]), data: [1] });
  };
  const quad = (
    sign: Sign, key: string, y: number, yaw: number, dx = 0, lift = 0, size = 1,
  ): void => {
    const cell = atlas.cell(key);
    const x = sceneX(sign.s, sign.u) + Math.cos(yaw) * dx + Math.sin(yaw) * lift;
    const z = -(sign.s - s0) - Math.sin(yaw) * dx + Math.cos(yaw) * lift;
    out.push({
      pool: 'sign',
      matrix: compose(x, deck(sign.s, sign.u) + y, z, yaw, [cell.width * size, cell.height * size, 1]),
      data: [...cell.rect],
    });
  };
  for (const sign of signsBetween(s0, s0 + CHUNK_LENGTH)) {
    const yaw = -roadHeading(sign.s) + (sign.forward ? 0 : Math.PI);
    const { face } = sign;
    if (face.kind === 'warning') {
      quad(sign, face.warning, 2.3, yaw);
      post(sign, 0, 2.1, yaw);
    } else if (face.kind === 'advisory') {
      quad(sign, `advisory${face.mph}`, 1.37, yaw, 0, 0.012);
    } else if (face.kind === 'distance') {
      quad(sign, faceKey(face), 1.2, yaw, 0, 0.012);
    } else if (face.kind === 'limit') {
      quad(sign, `limit${face.mph}`, 1.95, yaw);
      post(sign, 0, 1.9, yaw);
    } else if (face.kind === 'chevron') {
      quad(sign, face.right ? 'chevronRight' : 'chevronLeft', 1.4, yaw);
      post(sign, 0, 1.3, yaw);
    } else if (face.kind === 'mile') {
      quad(sign, 'milePlate', 0.95, yaw);
      post(sign, 0, 0.9, yaw);
      const [whole, part] = face.miles.toFixed(2).split('.') as [string, string];
      [whole, `.${part}`].forEach((line, row) => {
        [...line].forEach((digit, i) => {
          quad(sign, `digit${digit}`, 0.95 - row * 0.2, yaw, (i - (line.length - 1) / 2) * 0.095, 0.006, 0.74);
        });
      });
    } else {
      quad(sign, faceKey(face), 2.05, yaw);
      post(sign, -0.8, 2.1, yaw);
      post(sign, 0.8, 2.1, yaw);
    }
  }
}

function studs(s0: number, out: Item[]): void {
  const add = (s: number, u: number, y: number, colour: THREE.Color, size: readonly [number, number, number], roll = 0): void => {
    out.push({
      pool: 'stud',
      matrix: compose(sceneX(s, u), deck(s, u) + y, -(s - s0), -roadHeading(s), size, Math.atan(roadGrade(s)), roll),
      data: [], colour,
    });
  };
  for (let s = s0; s < s0 + CHUNK_LENGTH; s += 8) {
    add(s, 0, 0.002, AMBER, [1, 1, 1.1]);
    // Just outside the edge lines, wherever they are on a wide road.
    for (const side of [-1, 1]) {
      if ((s - s0) % 16 === 0) add(s + 3, narrow(s + 3, side * (STUD_U + extraWidth(s + 3))), 0.002, WHITE, [0.85, 0.85, 0.9]);
    }
    // Reflector tabs on the steel rail.
    if (railedAt(s + 2.4)) add(s + 2.4, 6.9, 0.64, AMBER, [0.35, 1, 0.7], Math.PI / 2);
  }
}

/** Loose gravel along both edges, and fallen rock under the cuttings. */
function pebbles(s0: number, index: number, out: Item[]): void {
  const random = randomStream(index * 457 + 3);
  for (let i = 0; i < 300; i++) {
    const s = s0 + random() * CHUNK_LENGTH;
    const side = random() < 0.5 ? -1 : 1;
    const fallen = side < 0 && i % 9 === 0 && cutHeight(s) > 3;
    const reach = Math.pow(random(), 0.55);
    // Gravel lies from the real edge line out; fallen rock beyond the barrier line.
    const u = fallen ? side * (6.4 + random() * 1.1) : narrow(s, side * (GRAVEL_U + extraWidth(s) + reach * 1.7));
    const size = fallen ? 0.07 + random() * random() * 0.22 : 0.012 + random() * random() * 0.05 * (0.4 + reach);
    const colour = STONES[Math.floor(random() * STONES.length)]!;
    const yaw = random() * Math.PI * 2;
    // None on a bridge deck, and nothing strewn inside a tunnel.
    if (onBridge(s) || inTunnel(s)) continue;
    const y = deck(s, u) + (Math.abs(u) < SHOULDER ? size * 0.2 : -0.1 + size * 0.3);
    out.push({ pool: 'pebble', matrix: compose(sceneX(s, u), y, -(s - s0), yaw, [size, size, size]), data: [], colour });
  }
}

function mailboxes(s0: number, sun: SunDirection, out: Item[]): void {
  for (const site of sitesBetween(s0 - 20, s0 + CHUNK_LENGTH)) {
    const track = drivewayFor(site);
    if (!track || site.kind === 'chapel' || site.kind === 'camp') continue;
    const s = track.mouth.s + 3.4;
    if (s < s0 || s >= s0 + CHUNK_LENGTH) continue;
    const side = Math.sign(site.u);
    const u = track.mouth.u + side * 0.55;
    const yaw = (side < 0 ? Math.PI / 2 : -Math.PI / 2) - roadHeading(s);
    const y = deck(s, u) - 0.12;
    out.push({
      pool: 'mailbox', matrix: compose(sceneX(s, u), y, -(s - s0), yaw),
      data: [sunVisibility(sceneX(s, u), y + 1.2, -s, sun)],
    });
  }
}

function pasture(index: number, sun: SunDirection, out: Item[]): void {
  const s0 = index * CHUNK_LENGTH;
  const fence = fenceBetween(s0, s0 + CHUNK_LENGTH);
  const grazers = grazersIn(index);
  if (fence.length === 0 && grazers.length === 0) return;
  const ground = createMeshGround(s0, 0);
  const lit = sunVisibility(sceneX(s0 + 60, -22), ground(s0 + 60, -22) + 1, -(s0 + 60), sun);
  for (const s of fence) {
    const y = ground(s, FENCE_U);
    const rise = ground(s + FENCE_LENGTH, FENCE_U) - y;
    const run = sceneX(s + FENCE_LENGTH, FENCE_U) - sceneX(s, FENCE_U);
    out.push({
      pool: 'fence',
      matrix: compose(sceneX(s, FENCE_U), y, -(s - s0), -Math.atan(run / FENCE_LENGTH),
        [1, 1, Math.hypot(1, run / FENCE_LENGTH)], Math.atan(rise / Math.hypot(FENCE_LENGTH, run))),
      data: [lit],
    });
  }
  for (const g of grazers) {
    out.push({
      pool: g.kind,
      matrix: compose(sceneX(g.s, g.u), ground(g.s, g.u), -(g.s - s0), g.yaw, [g.scale, g.scale, g.scale]),
      data: [lit],
    });
  }
}

function callBoxes(s0: number, out: Item[]): void {
  const spacing = 1130;
  for (let s = Math.ceil((s0 - 380) / spacing) * spacing + 380; s < s0 + CHUNK_LENGTH; s += spacing) {
    if (s < s0 || onBridge(s) || cutHeight(s) > 0.8) continue;
    const u = -9.35;
    out.push({
      pool: 'callBox', matrix: compose(sceneX(s, u), deck(s, u) - 0.1, -(s - s0), Math.PI / 4 - roadHeading(s)), data: [1],
    });
  }
}

function wires(index: number): ChunkRoadside['wires'] {
  const s0 = index * CHUNK_LENGTH;
  const ground = createMeshGround(s0, 0);
  const top = (s: number, du: number): THREE.Vector3 =>
    new THREE.Vector3(sceneX(s, POLE_U + du), ground(s, POLE_U) + 8.52, -(s - s0));
  // The middle wire rides an insulator on the pole head, a little higher.
  return polesBetween(s0, s0 + CHUNK_LENGTH).flatMap((s) => {
    const next = nextPole(s);
    if (next === null) return [];
    return [-0.82, 0, 0.82].map((du) => {
      const lift = du === 0 ? 0.37 : 0;
      return [top(s, du).setY(top(s, du).y + lift), top(next, du).setY(top(next, du).y + lift)] as const;
    });
  });
}

export function layoutChunk(index: number, atlas: SignAtlas, sun: SunDirection): ChunkRoadside {
  const s0 = index * CHUNK_LENGTH;
  const items: Item[] = [];
  walls(s0, sun, items);
  signs(s0, atlas, items);
  studs(s0, items);
  pebbles(s0, index, items);
  mailboxes(s0, sun, items);
  pasture(index, sun, items);
  callBoxes(s0, items);
  return { items, wires: wires(index) };
}
