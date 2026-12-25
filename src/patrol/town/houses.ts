/** Places the houses with everything on their lots: lawns, drives, paths, fences, beds and yard things. */
import * as THREE from 'three';
import { hash } from '../../core/noise';
import { hazed } from '../../world/atmosphere';
import type { Breakables } from './breakables';
import { plantEntrances } from './entrances';
import { frontYard, type FrontYard } from './frontYard';
import { nearestRoad } from './ground';
import { distantHouseGeometry, farHouseGeometry, HOUSE_D, HOUSE_W, houseGeometry, SHAPES } from './houseShapes';
import { KERB, PROFILES, type Lot, type Town } from './layout';
import { leafyMaterial } from './leafy';
import { fenceMaterial, lawnMaterial, walkMaterial } from './materials';
import { livery, LIVERY, partsMaterial } from './parts';
import type { Instanced, Put } from './rings';

/** Houses are drawn in full this close, as plain shapes beyond, and as plainer ones past that. */
const NEAR_HOUSE = 280;
const FAR_HOUSE = 800;
const YARD_REACH = 260;
const PANEL = 2.4;
const DRIVE = 4.9;
const FENCES = [0xc29a70, 0xb08a66, 0xe9e5da, 0x9c8063];
const HEDGE = [0x4f6d33, 0x5d7c3a, 0x476430];
const WALLS = [0xe9e2d2, 0xdccba9, 0xb9c6c6, 0xaebb9f, 0xe6d2ba, 0x9fb0be, 0xcfa98c, 0xf2eee4, 0x8f9a92, 0x7f95a5, 0xc9b79a, 0xd9d9d2];
const ROOFS = [0x7d7168, 0x82868a, 0x966a52, 0x6b6f73, 0x9c7a62, 0x5f5a57];
/** Three designs of one storey, then three of two. */
const DESIGNS = 3;

export interface Yards {
  readonly instanced: Instanced;
  readonly shrub: (x: number, z: number, size: number, seed: number) => void;
  readonly breakables: Breakables;
  readonly stone: THREE.Texture;
  readonly grass: { readonly map: THREE.Texture; readonly normalMap: THREE.Texture };
}

/** Where each driveway and each parking lot's entrance meets the sidewalk, kept clear of poles and street furniture. */
export function plantHouses(t: Town, { instanced, shrub, breakables, stone, grass }: Yards): [number, number][] {
  const cube = new THREE.BoxGeometry().translate(0, 0.5, 0);
  const paint = partsMaterial();
  const near = SHAPES.map((_, k) => [false, true].map((mirrored) =>
    instanced(houseGeometry(k, mirrored), paint, { reach: NEAR_HOUSE, shadow: true, extras: LIVERY })));
  const far = ([1, 2] as const).map((n) => instanced(farHouseGeometry(n), paint, { from: NEAR_HOUSE, reach: FAR_HOUSE, extras: LIVERY }));
  const distant = ([1, 2] as const).map((n) => instanced(distantHouseGeometry(n), paint, { from: FAR_HOUSE, extras: LIVERY }));
  const lawns = instanced(new THREE.PlaneGeometry().rotateX(-Math.PI / 2), lawnMaterial(grass.map, grass.normalMap), { reach: 420 });
  const slabs = instanced(cube, walkMaterial(stone), { reach: 420 });
  const aprons = instanced(apronGeometry(), walkMaterial(stone), { reach: 300 });
  const boards = instanced(cube, fenceMaterial(), { reach: 420, shadow: true });
  const plain = instanced(cube, hazed(new THREE.MeshStandardMaterial({ roughness: 0.8 })), { reach: YARD_REACH, shadow: true });
  const hedges = instanced(cube, leafyMaterial(false), { reach: YARD_REACH, shadow: true });
  const water = instanced(new THREE.PlaneGeometry().rotateX(-Math.PI / 2),
    hazed(new THREE.MeshStandardMaterial({ color: 0x2f9fb4, roughness: 0.06, envMapIntensity: 1.4 })), { reach: YARD_REACH });
  const net = instanced(new THREE.CylinderGeometry(0.5, 0.5, 1, 14).translate(0, 0.5, 0),
    hazed(new THREE.MeshStandardMaterial({ roughness: 0.7 })), { reach: YARD_REACH, shadow: true });
  const mouths = plantEntrances(t, slabs, aprons);

  for (const h of t.lots) {
    if (h.kind !== 'house') continue;
    const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
    const at = (across: number, out: number) => [h.x + c * across + s * out, h.z - s * across + c * out] as const;
    const garage = hash(h.seed) > 0.5 ? 1 : -1;
    const two = h.height > 4;
    const design = (two ? DESIGNS : 0) + Math.floor(hash(h.seed, 51) * DESIGNS);
    const wall = WALLS[Math.floor(hash(h.seed, 52) * WALLS.length)]!;
    const roof = ROOFS[Math.floor(hash(h.seed, 53) * ROOFS.length)]!;
    const colours = livery(wall, roof, hash(h.seed, 54));
    const w = h.hw * 2 / HOUSE_W, d = h.hd * 2 / HOUSE_D;
    near[design]![garage > 0 ? 0 : 1]!(h.x, 0, h.z, w, 1, d, h.yaw, undefined, colours);
    for (const shapes of [far, distant]) shapes[two ? 1 : 0]!(h.x, 0, h.z, w, 1, d, h.yaw, undefined, colours);

    const hit = h.backs ? null : nearestRoad(h.x, h.z, 60);
    const front = hit ? Math.max(2, hit.distance - h.hd - PROFILES[t.roads[hit.road]!.cls].walk + 0.05) : 4;
    const back = h.yard > 0 ? h.yard : 4;
    // The lot's own mown grass, a shade apart from its neighbours'.
    const yard = frontYard(t, h, front);
    const grassy = Math.max(yard.room(-h.hw), yard.room(0), yard.room(h.hw));
    const [gx, gz] = at(0, (grassy - back) / 2);
    lawns(gx, 0.012 + hash(h.seed, 60) * 0.02, gz, h.hw * 2 + 3.4, 1, h.hd * 2 + grassy + back, h.yaw,
      new THREE.Color().setHSL(0.2 + hash(h.seed, 61) * 0.08, 0.34 + hash(h.seed, 62) * 0.2, 0.52 + hash(h.seed, 63) * 0.12).getHex());

    fenceYard(h, at, boards, breakables);
    yardThings(h, at, garage, { plain, water, net, shrub });
    if (h.backs) continue;

    // The drive out to the road, over a dropped kerb, or level with the paving round a turning circle.
    const side = garage * h.hw * 0.55;
    const drive = yard.drive(side, DRIVE), level = yard.onCircle(side, DRIVE);
    const [dx, dz] = at(side, h.hd + drive / 2);
    slabs(dx, 0, dz, DRIVE, level ? 0.047 : KERB + 0.012, drive, h.yaw);
    const mouth = at(side, h.hd + drive);
    mouths.push([mouth[0], mouth[1]]);
    if (hit && !level) {
      const prof = PROFILES[t.roads[hit.road]!.cls];
      const [kx, kz] = at(side, hit.distance - prof.kerb);
      aprons(kx, 0, kz, 5.4, 1, 1, h.yaw);
    }
    // A path from the drive or the sidewalk to the door.
    const door = -garage * 0.6 * (h.hw / 7.25);
    const path = yard.room(door);
    const [px, pz] = at(door, h.hd + path / 2);
    if (hash(h.seed, 64) < 0.65) slabs(px, 0, pz, 1.2, 0.06, path, h.yaw);
    frontGarden(h, at, garage, yard, { plain, hedges, shrub, breakables });
  }
  return mouths;
}

type At = (across: number, out: number) => readonly [number, number];

/** The back-yard fence, in panels: across the back and down both sides to the house. */
function fenceYard(h: Lot, at: At, boards: Put, breakables: Breakables) {
  if (h.yard <= 0) return;
  const colour = FENCES[Math.floor(hash(h.seed, 55) * FENCES.length)]!;
  const run = (x0: number, z0: number, x1: number, z1: number) => {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(length / PANEL));
    const yaw = Math.atan2(-(z1 - z0), x1 - x0);
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      const x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f;
      const id = boards(x, 0, z, length / n, 1.6, 0.08, yaw, colour);
      breakables.add({ x, z, hw: length / n / 2, hd: 0.05, yaw, height: 1.6, colour, kind: 'wood', parts: [[boards, id]] });
    }
  };
  const back = -(h.hd + h.yard), edge = h.hw + 1.2;
  const a = at(-edge, back), b = at(edge, back), c = at(-edge, -h.hd), d = at(edge, -h.hd);
  run(a[0], a[1], b[0], b[1]);
  run(c[0], c[1], a[0], a[1]);
  run(b[0], b[1], d[0], d[1]);
}

interface Things { readonly plain: Put; readonly water: Put; readonly net: Put; readonly shrub: Yards['shrub'] }

/** A pool, a shed, a trampoline or a table in some of the back yards, and shrubs along the fence. */
function yardThings(h: Lot, at: At, garage: number, { plain, water, net, shrub }: Things) {
  if (h.yard < 6) return;
  const mid = -(h.hd + h.yard * 0.55);
  const roll = hash(h.seed, 70);
  const [x, z] = at(garage * 2.5, mid);
  if (roll < 0.14) {
    plain(x, 0, z, 8.4, 0.05, 4.8, h.yaw, 0xcfc8ba);
    water(x, 0.07, z, 7, 1, 3.4, h.yaw);
  } else if (roll < 0.3) {
    const [sx, sz] = at(garage * (h.hw - 1), -(h.hd + h.yard - 1.6));
    plain(sx, 0, sz, 2.6, 2.1, 2, h.yaw, 0x9a8468);
    plain(sx, 2.1, sz, 3, 0.18, 2.4, h.yaw, 0x55504b);
  } else if (roll < 0.42) {
    net(x, 0.75, z, 3.4, 0.08, 3.4, 0, 0x22262a);
    net(x, 0.7, z, 3.7, 0.08, 3.7, 0, 0x2b66a8);
    for (const a of [0.6, 2.2, 3.8, 5.4]) plain(x + Math.cos(a) * 1.7, 0, z + Math.sin(a) * 1.7, 0.08, 0.75, 0.08, 0, 0x8b9296);
  } else if (roll < 0.6) {
    const [tx, tz] = at(-garage * 1.5, -(h.hd + 2.6));
    plain(tx, 0, tz, 4.2, 0.08, 3.4, h.yaw, 0x9b8a72);
    plain(tx, 0.7, tz, 1.7, 0.06, 0.95, h.yaw, 0x7a5a3c);
    for (const o of [-0.8, 0.8]) {
      const [bx, bz] = at(-garage * 1.5, -(h.hd + 2.6) + o);
      plain(bx, 0.42, bz, 1.6, 0.05, 0.3, h.yaw, 0x7a5a3c);
    }
    plain(tx, 0, tz, 0.12, 0.7, 0.12, h.yaw, 0x4a3a2a);
  }
  const n = Math.floor(hash(h.seed, 71) * 4);
  for (let k = 0; k < n; k++) {
    const [bx, bz] = at((k / 3 - 0.5) * h.hw * 1.8, -(h.hd + h.yard - 0.9));
    shrub(bx, bz, 1 + hash(h.seed, 72 + k), h.seed + k);
  }
}

/** Beds along the house, a hedge or a picket fence by the sidewalk, a mailbox and the bins. */
function frontGarden(h: Lot, at: At, garage: number, yard: FrontYard, { plain, hedges, shrub, breakables }: {
  plain: Put; hedges: Put; shrub: Yards['shrub']; breakables: Breakables;
}) {
  const beds = 2 + Math.floor(hash(h.seed, 5) * 3);
  for (let k = 0; k < beds; k++) {
    const across = -garage * (2.6 + (k / Math.max(1, beds - 1)) * (h.hw - 3.2));
    const [x, z] = at(across, h.hd + 0.75);
    shrub(x, z, 0.8 + hash(h.seed, 10 + k) * 0.6, h.seed + 40 + k);
  }
  const roll = hash(h.seed, 73);
  const x0 = 2, x1 = h.hw + 1;
  const depth = yard.room(-garage * x0);
  // None round a turning circle, where the panels could not follow the curve.
  if (depth > 4 && yard.room(-garage * x1) === depth && roll < 0.42) {
    // Set back from the sidewalk, from the edge of the lot to beside the path.
    const hedge = roll < 0.24;
    const colour = hedge ? HEDGE[Math.floor(hash(h.seed, 74) * HEDGE.length)]! : 0xefece4;
    const n = Math.max(1, Math.round((x1 - x0) / 1.8));
    for (let k = 0; k < n; k++) {
      const across = -garage * (x0 + (k + 0.5) * (x1 - x0) / n);
      const out = h.hd + depth - 0.8;
      const [x, z] = at(across, out);
      const length = (x1 - x0) / n;
      const parts: [Put, number][] = [];
      if (hedge) parts.push([hedges, hedges(x, 0, z, length + 0.02, 0.8 + hash(h.seed, 75) * 0.35, 0.7, h.yaw, colour)]);
      else {
        for (const y of [0.3, 0.7]) parts.push([plain, plain(x, y, z, length, 0.08, 0.04, h.yaw, colour)]);
        for (let q = 0; q < 6; q++) {
          const [qx, qz] = at(across + (q / 6 - 0.42) * length, out + 0.02);
          parts.push([plain, plain(qx, 0, qz, 0.1, 0.98, 0.03, h.yaw, colour)]);
        }
      }
      breakables.add({ x, z, hw: length / 2, hd: hedge ? 0.35 : 0.05, yaw: h.yaw, height: 0.9, colour, kind: hedge ? 'hedge' : 'wood', parts });
    }
  }
  // The mailbox stands by the drive, on the far side from the house's bins.
  const side = garage * h.hw * 0.55;
  const post = side + garage * 2.9;
  const [mx, mz] = at(post, h.hd + yard.room(post) - 0.35);
  const metal = hash(h.seed, 6) < 0.6 ? 0x2b2f33 : 0xe8e4da;
  breakables.add({ x: mx, z: mz, hw: 0.18, hd: 0.25, yaw: h.yaw, height: 1.2, colour: metal, kind: 'metal', parts: [
    [plain, plain(mx, 0, mz, 0.1, 1.05, 0.1, h.yaw, 0x8b7258)], [plain, plain(mx, 1.05, mz, 0.26, 0.24, 0.5, h.yaw, metal)],
  ] });
  if (hash(h.seed, 76) < 0.3) {
    const bins = [0x2f4a35, 0x27486b, 0x3a3d40];
    const count = 1 + Math.floor(hash(h.seed, 77) * 2);
    for (let k = 0; k < count; k++) {
      const across = side - garage * (2.95 + k * 0.75);
      const [x, z] = at(across, h.hd + yard.room(across) - 0.5);
      const colour = bins[(k + Math.floor(hash(h.seed, 78) * 3)) % 3]!;
      breakables.add({ x, z, hw: 0.3, hd: 0.35, yaw: h.yaw, height: 1.1, colour, kind: 'plastic', parts: [
        [plain, plain(x, 0, z, 0.55, 0.98, 0.6, h.yaw, colour)], [plain, plain(x, 0.98, z, 0.6, 0.07, 0.68, h.yaw, colour)],
      ] });
    }
  }
}

/** The dropped kerb: a metre-wide wedge, its foot on the road (+Z) and its top level with the sidewalk. */
function apronGeometry(): THREE.BufferGeometry {
  const y = KERB + 0.012, foot = 0.055;
  const v = [-0.5, foot, 0.62, 0.5, foot, 0.62, 0.5, y, 0.02, -0.5, y, 0.02];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}
