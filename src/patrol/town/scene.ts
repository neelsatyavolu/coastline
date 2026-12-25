/**
 * The town's scenery. Roads, sidewalks, walls, houses, malls and lamps are built once;
 * detailed trees and the traffic lights near the driver are refreshed as it moves.
 */
import * as THREE from 'three';
import { hash } from '../../core/noise';
import type { FeatureFactory } from '../../game/feature';
import { hazed } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';
import { SPECIES, treeGeometry } from '../../world/flora/trees';
import { foliageDepthMaterial, foliageMaterial } from '../../world/foliage';
import { facade } from './facade';
import { utilityLines } from './poles';
import { streetSigns } from './streetSigns';
import { nearestRoad, TOWN_HEIGHT } from './ground';
import { roadGeometry, roofGeometry, shrubGeometry, walkGeometry, wallGeometry } from './geometry';
import { PROFILES, town } from './layout';
import { fenceMaterial, garageMaterial, grassMaterial, houseMaterial, roadMaterial, walkMaterial } from './materials';
import { sampleAt } from './path';
import { phases, signal } from './signals';

const METAL = 0x343d41;
const STORES = [
  ['VALLEY MARKET', '#346546'], ['PACIFIC BANK', '#145a6d'], ['DONUTS', '#9a332b'], ['PHARMACY', '#164a41'],
  ['HARDWARE', '#825132'], ['NAILS & SPA', '#57372c'], ['PIZZA', '#9a332b'], ['DRY CLEAN', '#28445c'],
  ['TACOS', '#825132'], ['AUTO PARTS', '#343337'],
] as const;
const NEAR_TREES = 420;
/** Trees in the woods are drawn in full only this close. */
const NEAR_WOODS = 260;
const TREE_CAP = 640;
const FENCE = 0xc29a70;
const BUSHES = [0x3f5a2a, 0x4d6b31, 0x56702f, 0x3a5232];

function placard(text: string, fill: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f6f4e7';
  ctx.font = '600 96px "Barlow Semi Condensed", sans-serif';
  ctx.fillText(text, 512, 84, 940);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return hazed(new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0x777777 }));
}

export const createTownScene: FeatureFactory = async ({ loader, sky }) => {
  const [road, lawn, stone, atlas, bark] = await Promise.all([
    roadMaterial(loader), grassMaterial(loader), loader.texture('tex/gravel_diff.webp'),
    loader.texture('vegetation/atlas.webp', { colour: true, repeat: false }),
    loader.texture('tex/bark_diff.webp', { colour: true }),
  ]);
  const t = town();
  const group = new THREE.Group();
  group.name = 'Town';
  group.position.y = TOWN_HEIGHT;

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), lawn);
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  const roads = new THREE.Mesh(roadGeometry(t), road);
  roads.receiveShadow = true;
  const walk = walkMaterial(stone);
  const walks = new THREE.Mesh(walkGeometry(t), walk);
  walks.receiveShadow = true;
  const walls = new THREE.Mesh(wallGeometry(t), hazed(new THREE.MeshStandardMaterial({
    color: 0xb9b4a8, roughness: 0.9, side: THREE.DoubleSide })));
  walls.castShadow = walls.receiveShadow = true;
  group.add(ground, roads, walks, walls);

  const pose = new THREE.Object3D();
  const tint = new THREE.Color();
  function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, shadow = false) {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count));
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    const put = (x: number, y: number, z: number, w = 1, h = 1, d = 1, yaw = 0, colour?: number) => {
      if (mesh.count >= count) return;
      pose.position.set(x, y, z);
      pose.rotation.set(0, yaw, 0);
      pose.scale.set(w, h, d);
      pose.updateMatrix();
      if (colour !== undefined) mesh.setColorAt(mesh.count, tint.setHex(colour));
      mesh.setMatrixAt(mesh.count++, pose.matrix);
    };
    return Object.assign(put, { mesh });
  }
  const cube = new THREE.BoxGeometry().translate(0, 0.5, 0);
  const flat = new THREE.PlaneGeometry();
  const houses = t.lots.filter((l) => l.kind === 'house');
  const malls = t.lots.filter((l) => l.kind === 'mall');

  /** Where each driveway meets the sidewalk, kept clear of utility poles. */
  const mouths: [number, number][] = [];
  // Houses: walls, a gable roof, a garage door and a driveway out to the sidewalk.
  // Which way along the front the door sits, as a share of the width: away from the garage.
  const shell = cube.clone();
  const doors = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, houses.length)), 1);
  shell.setAttribute('aDoor', doors);
  const siding = instanced(shell, houseMaterial(), houses.length, true);
  const roofs = instanced(roofGeometry(), hazed(new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide })), houses.length, true);
  // Its own copy: one material compiled both with and without instancing loses its texture binding.
  const drives = instanced(cube, walkMaterial(stone), houses.length);
  const garages = instanced(flat, garageMaterial(), houses.length);
  const porchRoofs = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0xece9e1, roughness: 0.7 })), houses.length, true);
  const porchPosts = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.6 })), houses.length * 2, true);
  const steps = instanced(cube, walkMaterial(stone), houses.length);
  // A lamp beside each front door, lit after dark like the street lamps.
  const porchGlass = hazed(new THREE.MeshStandardMaterial({ color: 0xf3e6cc, emissive: 0xffd49a }));
  const porchLamps = instanced(cube, porchGlass, houses.length);
  const fences = instanced(cube, fenceMaterial(), houses.length * 3, true);
  const mail = instanced(cube, hazed(new THREE.MeshStandardMaterial({ roughness: 0.8 })), houses.length * 2);
  const bushes = instanced(shrubGeometry(),
    hazed(new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true })), houses.length * 4, true);
  const chimneys = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x7d5a4a, roughness: 0.9 })), houses.length, true);
  for (const h of houses) {
    const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
    const side = (hash(h.seed) > 0.5 ? 1 : -1) * h.hw * 0.55;
    const doorShare = side < 0 && !h.backs ? 0.68 : 0.32;
    doors.setX(siding.mesh.count, h.backs ? -doorShare : doorShare);
    siding(h.x, 0, h.z, h.hw * 2, h.height, h.hd * 2, h.yaw, h.colour);
    const pitch = 2.2 + h.hw * 0.12;
    roofs(h.x, h.height, h.z, h.hw * 2 + 0.9, pitch, h.hd * 2 + 0.9, h.yaw, h.roof);
    // Local +Z faces the street.
    const fx = s, fz = c, rx = c, rz = -s;
    const at = (across: number, out: number) => [h.x + rx * across + fx * out, h.z + rz * across + fz * out] as const;
    if (hash(h.seed, 3) < 0.45) {
      const [cx, cz] = at(h.hw * 0.62 * (hash(h.seed, 4) < 0.5 ? -1 : 1), 0);
      chimneys(cx, h.height, cz, 0.9, pitch * 0.75 + 1, 0.9, h.yaw);
    }
    // The back-yard fence: across the back and down both sides to the house.
    if (h.yard > 0) {
      const back = -(h.hd + h.yard), width = h.hw * 2 + 2.4;
      const [bx, bz] = at(0, back);
      fences(bx, 0, bz, width, 1.5, 0.1, h.yaw, FENCE);
      for (const side of [-1, 1]) {
        const [sx, sz] = at(side * (h.hw + 1.2), -h.hd - h.yard / 2);
        fences(sx, 0, sz, 0.1, 1.5, h.yard, h.yaw, FENCE);
      }
    }
    // A step up to the front door, under a porch roof on posts or a plain canopy.
    const doorX = (doorShare * 2 - 1) * h.hw;
    const [dx, dz] = at(doorX, h.hd + 0.3);
    steps(dx, 0, dz, 1.9, 0.2, 0.6, h.yaw);
    const [lx, lz] = at(doorX + 0.85, h.hd + 0.06);
    porchLamps(lx, 1.85, lz, 0.18, 0.28, 0.12, h.yaw);
    const deep = hash(h.seed, 7) < 0.6;
    const [px, pz] = at(doorX, h.hd + (deep ? 0.95 : 0.45));
    porchRoofs(px, 2.5, pz, deep ? 2.9 : 1.9, 0.16, deep ? 1.9 : 0.9, h.yaw);
    if (deep) {
      for (const post of [-1.3, 1.3]) {
        const [qx, qz] = at(doorX + post, h.hd + 1.75);
        porchPosts(qx, 0, qz, 0.14, 2.5, 0.14, h.yaw);
      }
    }
    // Shrubs along the front of the house, clear of the garage, its drive and the porch.
    const shrubs = 2 + Math.floor(hash(h.seed, 5) * 3);
    for (let k = 0; k < shrubs; k++) {
      const f = k / Math.max(1, shrubs - 1);
      const across = h.backs ? (f - 0.5) * h.hw * 1.6 : -Math.sign(side) * h.hw * (0.15 + 0.75 * f);
      if (Math.abs(across - doorX) < 1.9) continue;
      const [qx, qz] = at(across, h.hd + 0.8);
      const size = 1 + hash(h.seed, 10 + k) * 0.8;
      bushes(qx, 0, qz, size * 1.2, size, size * 1.2, hash(h.seed, 20 + k) * 6, BUSHES[k % BUSHES.length]);
    }
    if (h.backs) continue;
    const hit = nearestRoad(h.x, h.z, 60);
    const walkEdge = hit ? PROFILES[t.roads[hit.road]!.cls].walk : h.hd + 6;
    const length = Math.max(2, (hit?.distance ?? h.hd + 8) - h.hd - walkEdge + 0.3);
    drives(h.x + rx * side + fx * (h.hd + length / 2), 0.0, h.z + rz * side + fz * (h.hd + length / 2), 3.4, 0.06, length, h.yaw);
    mouths.push([h.x + rx * side + fx * (h.hd + length), h.z + rz * side + fz * (h.hd + length)]);
    garages(h.x + rx * side + fx * (h.hd + 0.03), 1.15, h.z + rz * side + fz * (h.hd + 0.03), 2.9, 2.2, 1, h.yaw);
    // A mailbox on a post at the end of the drive.
    const mx = h.x + rx * (side + Math.sign(side || 1) * 2.4) + fx * (h.hd + length - 0.4);
    const mz = h.z + rz * (side + Math.sign(side || 1) * 2.4) + fz * (h.hd + length - 0.4);
    mail(mx, 0, mz, 0.1, 1.05, 0.1, h.yaw, 0x8b7258);
    mail(mx, 1.05, mz, 0.26, 0.24, 0.5, h.yaw, hash(h.seed, 6) < 0.6 ? 0x2b2f33 : 0xe8e4da);
  }

  group.add(utilityLines(t, mouths, instanced));
  streetSigns(t, instanced);

  // Strip malls: storefront shells, a parapet and a sign over each unit.
  const shells = instanced(cube, facade(stone), malls.length, true);
  const trim = instanced(cube, hazed(new THREE.MeshStandardMaterial({ roughness: 0.6 })), malls.length * 2);
  const signs = STORES.map(([name, fill]) => instanced(flat, placard(name, fill), 64));
  for (const m of malls) {
    const c = Math.cos(m.yaw), s = Math.sin(m.yaw);
    const fx = s, fz = c, rx = c, rz = -s;
    shells(m.x, 0, m.z, m.hw * 2, m.height, m.hd * 2, m.yaw, m.colour);
    trim(m.x, m.height, m.z, m.hw * 2 + 0.4, 0.9, m.hd * 2 + 0.4, m.yaw, 0xa9a49a);
    trim(m.x + fx * (m.hd + 1.2), 3.3, m.z + fz * (m.hd + 1.2), m.hw * 2, 0.3, 2.4, m.yaw, METAL);
    const units = Math.max(2, Math.round(m.hw * 2 / 16));
    for (let k = 0; k < units; k++) {
      const along = (k + 0.5) / units * m.hw * 2 - m.hw;
      const sign = signs[Math.floor(hash(m.seed, k) * signs.length)]!;
      sign(m.x + rx * along + fx * (m.hd + 0.05), m.height - 1.6, m.z + rz * along + fz * (m.hd + 0.05),
        Math.min(11, m.hw * 2 / units - 2), 1.6, 1, m.yaw);
    }
  }

  // Street lamps: arms over the main roads, and twin arms over the highway median.
  const lampGlass = hazed(new THREE.MeshStandardMaterial({ emissive: 0xffe4bf }));
  const posts = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x5c6266, roughness: 0.5 })), t.lamps.length * 3);
  const heads = instanced(cube, lampGlass, t.lamps.length * 2);
  for (const lamp of t.lamps) {
    const hit = nearestRoad(lamp.x, lamp.z, 4);
    const twin = hit && t.roads[hit.road]!.cls === 'highway';
    posts(lamp.x, 0, lamp.z, 0.22, 9.4, 0.22, lamp.yaw, METAL);
    // Main-road lamps already face the road; a median lamp's yaw is the highway's heading.
    const tx = Math.sin(lamp.yaw), tz = -Math.cos(lamp.yaw);
    for (const arm of twin ? [-1, 1] : [1]) {
      const yaw = twin ? Math.atan2(-tz * arm, tx * arm) : lamp.yaw;
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      posts(lamp.x + dx * 1.6, 9.2, lamp.z + dz * 1.6, 0.14, 0.14, 3.2, yaw, METAL);
      heads(lamp.x + dx * 3, 9.05, lamp.z + dz * 3, 0.5, 0.08, 1.3, yaw);
    }
  }

  // Traffic lights: a pole on each signalled approach with a head over the lanes.
  interface Head { x: number; z: number; yaw: number; node: number; road: number }
  const lights: Head[] = [];
  const poles = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x2e3336, roughness: 0.5 })), 4000);
  const housings = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.6 })), 2000);
  for (const node of t.nodes) {
    if (!phases(node.id)) continue;
    for (const id of node.roads) {
      const r = t.roads[id]!;
      const prof = PROFILES[r.cls];
      const arriving = r.to === node.id;
      const s = arriving ? r.path.length - node.radius + 3 : node.radius - 3;
      const p = sampleAt(r.path, Math.max(0, Math.min(r.path.length, s)));
      const tx = arriving ? p.tx : -p.tx, tz = arriving ? p.tz : -p.tz;
      const rx = -tz, rz = tx;
      const yaw = Math.atan2(-tx, -tz);
      const px = p.x + rx * (prof.walk - 0.8), pz = p.z + rz * (prof.walk - 0.8);
      const reach = prof.walk - 0.8 - prof.lanes[0]! * 0.8;
      poles(px, 0, pz, 0.26, 6.8, 0.26, yaw);
      const armYaw = Math.atan2(-rx, -rz);
      poles(px - rx * reach / 2, 6.4, pz - rz * reach / 2, 0.16, 0.16, reach, armYaw);
      for (const along of [0.45, 0.85]) {
        const hx = px - rx * reach * along, hz = pz - rz * reach * along;
        housings(hx, 5.2, hz, 0.42, 1.3, 0.38, yaw);
        lights.push({ x: hx - tx * 0.2, z: hz - tz * 0.2, yaw, node: node.id, road: id });
      }
    }
  }
  // Stop signs where a neighbourhood street meets a junction without lights.
  const stopPosts = instanced(cube, hazed(new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.5 })), 3000);
  const stops = instanced(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 8).rotateX(Math.PI / 2).rotateZ(Math.PI / 8),
    hazed(new THREE.MeshStandardMaterial({ color: 0xb3141b, roughness: 0.5 })), 3000);
  for (const node of t.nodes) {
    if (node.roads.length < 3 || phases(node.id)) continue;
    for (const id of node.roads) {
      const r = t.roads[id]!;
      if (r.cls !== 'local') continue;
      const arriving = r.to === node.id;
      const s = arriving ? r.path.length - node.radius + 1 : node.radius - 1;
      const p = sampleAt(r.path, Math.max(0, Math.min(r.path.length, s)));
      const tx = arriving ? p.tx : -p.tx, tz = arriving ? p.tz : -p.tz;
      const rx = -tz, rz = tx;
      const out = PROFILES.local.kerb + 0.9;
      const yaw = Math.atan2(-tx, -tz);
      stopPosts(p.x + rx * out, 0, p.z + rz * out, 0.07, 2.2, 0.07, yaw);
      stops(p.x + rx * out - tx * 0.06, 2.45, p.z + rz * out - tz * 0.06, 1, 1, 1, yaw);
    }
  }

  const lamp = (colour: number, glow: number) => instanced(new THREE.SphereGeometry(0.15, 10, 6),
    hazed(new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: glow })), lights.length);
  // Red at full glow tone-maps to orange and reads as amber: it is kept dimmer.
  const red = lamp(0xff2a12, 0.8), amber = lamp(0xffa21a, 3), green = lamp(0x22f08a, 3);

  // Trees: full models near the driver, simple ones further out.
  const time = { value: 0 };
  const foliage = foliageMaterial({ atlas, bark, sun: sky.sunDirection, time, fade: 0 });
  const depth = foliageDepthMaterial(atlas);
  const detailed = (['oak', 'eucalyptus'] as const).map((kind) => {
    const geometry = treeGeometry(kind, 827);
    const info = new THREE.InstancedBufferAttribute(new Float32Array(TREE_CAP * 3), 3);
    for (let i = 0; i < TREE_CAP; i++) info.setXYZ(i, SPECIES[kind].cell, hash(i) * 0.72, 0.89);
    geometry.setAttribute('info', info);
    const put = instanced(geometry, foliage, TREE_CAP, true);
    put.mesh.customDepthMaterial = depth;
    return put;
  });
  const crowns = instanced(new THREE.IcosahedronGeometry(0.5, 1).translate(0, 1.15, 0),
    hazed(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true })), t.trees.length);
  const trunks = instanced(new THREE.CylinderGeometry(0.07, 0.1, 1, 6).translate(0, 0.5, 0),
    hazed(new THREE.MeshStandardMaterial({ color: 0x4b3a2c, roughness: 1 })), t.trees.length);

  function plantTrees(cx: number, cz: number) {
    for (const put of [...detailed, crowns, trunks]) put.mesh.count = 0;
    for (const tree of t.trees) {
      const d = Math.hypot(tree.x - cx, tree.z - cz);
      const roll = hash(tree.x, tree.z);
      if (d < (tree.wood ? NEAR_WOODS : NEAR_TREES)) {
        detailed[tree.kind]!(tree.x, 0, tree.z, tree.size * 0.78, tree.size, tree.size * 0.78, roll * 20);
      } else {
        crowns(tree.x, 0, tree.z, tree.size * 0.75, tree.size * 0.8, tree.size * 0.75, 0,
          roll > 0.5 ? 0x4f6a2e : 0x5d7634);
        trunks(tree.x, 0, tree.z, tree.size * 0.75, tree.size * 0.45, tree.size * 0.75);
      }
    }
    for (const put of [...detailed, crowns, trunks]) {
      put.mesh.instanceMatrix.needsUpdate = true;
      if (put.mesh.instanceColor) put.mesh.instanceColor.needsUpdate = true;
    }
  }

  function showLights(cx: number, cz: number) {
    for (const put of [red, amber, green]) put.mesh.count = 0;
    for (const head of lights) {
      if (Math.abs(head.x - cx) > 700 || Math.abs(head.z - cz) > 700) continue;
      const state = signal(head.node, head.road);
      const put = state === 'green' ? green : state === 'amber' ? amber : red;
      const y = state === 'green' ? 4.8 : state === 'amber' ? 5.2 : 5.6;
      put(head.x, y, head.z, 1, 1, 1, head.yaw);
    }
    for (const put of [red, amber, green]) put.mesh.instanceMatrix.needsUpdate = true;
  }

  doors.needsUpdate = true;
  for (const put of [siding, roofs, drives, garages, porchRoofs, porchPosts, steps, porchLamps, fences, mail, bushes, chimneys, shells, trim, ...signs, posts, heads, poles, housings, stopPosts, stops]) {
    put.mesh.instanceMatrix.needsUpdate = true;
    if (put.mesh.instanceColor) put.mesh.instanceColor.needsUpdate = true;
  }

  let lastX = Infinity, lastZ = Infinity;
  return {
    group,
    update({ car, time: elapsed }) {
      time.value = elapsed;
      lampGlass.emissiveIntensity = 0.1 + lens.uNight.value * 4;
      porchGlass.emissiveIntensity = lens.uNight.value * 2.5;
      showLights(car.x, car.z);
      if (Math.hypot(car.x - lastX, car.z - lastZ) < 100) return;
      plantTrees(car.x, car.z);
      lastX = car.x;
      lastZ = car.z;
    },
  };
};
