/** Static meshes built once from the town layout: road surfaces, sidewalks and highway walls. */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CIRCLE, RING } from './frontYard';
import { junctionOutline } from './junction';
import { KERB, kerbShare, PROFILES, RAMP, type Road, type Town, type Wall } from './layout';
import { sampleAt, type Path } from './path';
import { phases } from './signals';

const CLASS = { local: 0, arterial: 1, highway: 2 } as const;

class Builder {
  readonly position: number[] = [];
  readonly uv: number[] = [];
  readonly road: number[] = [];
  readonly info: number[] = [];
  readonly index: number[] = [];

  vertex(x: number, y: number, z: number, along = 0, across = 0, info: readonly number[] = [-1, 0, 0, 0]) {
    this.position.push(x, y, z);
    this.uv.push(x / 7, z / 7);
    this.road.push(along, across);
    this.info.push(...info);
    return this.position.length / 3 - 1;
  }

  /** Wound so the face points up when a, b run along the left edge and c, d back down the right. */
  quad(a: number, b: number, c: number, d: number) {
    this.index.push(a, c, b, a, d, c);
  }

  /** A strip between two offsets either side of a path, + to the right of travel. */
  ribbon(path: Path, left: number, right: number, y: number, info: readonly number[], from = 0, to = path.length) {
    let previous: [number, number] | null = null;
    const add = (s: number) => {
      const q = sampleAt(path, s);
      const rx = -q.tz, rz = q.tx;
      const a = this.vertex(q.x + rx * left, y, q.z + rz * left, s, left, info);
      const b = this.vertex(q.x + rx * right, y, q.z + rz * right, s, right, info);
      if (previous) this.quad(previous[0], a, b, previous[1]);
      previous = [a, b];
    };
    add(from);
    for (let i = 1; i < path.cum.length - 1; i++) if (path.cum[i]! > from && path.cum[i]! < to) add(path.cum[i]!);
    add(to);
  }

  disc(x: number, z: number, radius: number, y: number, info: readonly number[] = [-1, 0, 0, 0]) {
    const centre = this.vertex(x, y, z, 0, 0, info);
    const n = 28;
    const first = this.position.length / 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.vertex(x + Math.cos(a) * radius, y, z + Math.sin(a) * radius, 0, 0, info);
    }
    for (let i = 0; i < n; i++) this.index.push(centre, first + ((i + 1) % n), first + i);
  }

  /** A fan from x, z round an outline. */
  fan(x: number, z: number, outline: readonly (readonly [number, number])[], y: number) {
    const centre = this.vertex(x, y, z);
    const first = this.position.length / 3;
    for (const [px, pz] of outline) this.vertex(px, y, pz);
    outline.forEach((_, i) => this.index.push(centre, first + ((i + 1) % outline.length), first + i));
  }

  rect(x: number, z: number, hw: number, hd: number, yaw: number, y: number, info: readonly number[]) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const corner = (a: number, b: number) =>
      this.vertex(x + a * c + b * s, y, z - a * s + b * c, a, b, info);
    const v = [corner(-hw, -hd), corner(hw, -hd), corner(hw, hd), corner(-hw, hd)];
    this.index.push(v[0]!, v[2]!, v[1]!, v[0]!, v[3]!, v[2]!);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.road, 2));
    geometry.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 4));
    geometry.setIndex(this.index);
    geometry.computeVertexNormals();
    // Ribbons wind either way along a path; every face of this ground points up.
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Half the width of the asphalt. */
const carriageway = (road: Road) => (road.cls === 'highway' ? PROFILES[road.cls].walk : PROFILES[road.cls].kerb);

/** Carriageways with their paint, bare junctions, cul-de-sac turning circles and parking lots. */
export function roadGeometry(town: Town): THREE.BufferGeometry {
  const b = new Builder();
  for (const road of town.roads) {
    const start = town.nodes[road.from]!, end = town.nodes[road.to]!;
    const clearFrom = start.roads.length > 2 ? start.radius : 0;
    const clearTo = road.path.length - (end.roads.length > 2 ? end.radius : end.roads.length === 1 ? 10 : 0);
    const flags = (phases(end.id) ? 1 : 0) + (phases(start.id) ? 2 : 0);
    const half = carriageway(road);
    b.ribbon(road.path, -half, half, 0.05, [CLASS[road.cls], clearFrom, clearTo, flags]);
  }
  for (const node of town.nodes) {
    if (node.roads.length > 2) b.fan(node.x, node.z, junctionOutline(node, town.roads, carriageway, node.radius + 1, 4), 0.06);
    if (node.roads.length === 1) b.disc(node.x, node.z, CIRCLE, 0.055);
  }
  for (const pad of town.pads) b.rect(pad.x, pad.z, pad.hw, pad.hd, pad.yaw, 0.045, [3, pad.hd, 0, 0]);
  return b.build();
}

/** Strips along paths, each with its own slope, for raised sidewalks and kerbs. */
class Strips {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly index: number[] = [];

  /** A strip between two offsets from a path; heights are given along it. */
  add(path: Path, stops: readonly number[], a: number, ya: (s: number) => number, b: number, yb: (s: number) => number, tilt: readonly [number, number]) {
    let previous = -1;
    for (const s of stops) {
      const q = sampleAt(path, s);
      const rx = -q.tz, rz = q.tx;
      const first = this.position.length / 3;
      this.position.push(q.x + rx * a, ya(s), q.z + rz * a, q.x + rx * b, yb(s), q.z + rz * b);
      for (let k = 0; k < 2; k++) this.normal.push(rx * tilt[0], tilt[1], rz * tilt[0]);
      // Wound to face up whichever side of the road the strip is on.
      if (previous >= 0) {
        this.index.push(...(b > a ? [previous, previous + 1, first, first, previous + 1, first + 1]
          : [previous, first, previous + 1, first, first + 1, previous + 1]));
      }
      previous = first;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setIndex(this.index);
    return g;
  }
}

/** Distances along a road at which its sidewalk changes direction or height. */
function walkStops(town: Town, road: Road): number[] {
  const { path } = road;
  const stops = new Set([0, path.length, ...path.cum]);
  for (const [id, from] of [[road.from, 0], [road.to, path.length]] as const) {
    const node = town.nodes[id]!;
    if (node.roads.length === 2) continue;
    const flat = node.roads.length === 1 ? 15.6 : node.radius + 4;
    for (const d of [flat, flat + RAMP / 3, flat + 2 * RAMP / 3, flat + RAMP]) stops.add(from === 0 ? d : from - d);
  }
  return [...stops].filter((s) => s >= 0 && s <= path.length).sort((a, b) => a - b);
}

const FLAT = 0.035;

/** Raised sidewalks along the main roads and streets, level at the corners, and the paved ring round each turning circle. */
export function walkGeometry(town: Town): { walks: THREE.BufferGeometry; corners: THREE.BufferGeometry; kerbs: THREE.BufferGeometry } {
  const walks = new Strips(), kerbs = new Strips();
  for (const road of town.roads) {
    if (road.cls === 'highway') continue;
    const { kerb, walk } = PROFILES[road.cls];
    const stops = walkStops(town, road);
    const top = (s: number) => FLAT + (KERB - FLAT) * kerbShare(town, road, s);
    for (const side of [1, -1]) {
      kerbs.add(road.path, stops, side * kerb, () => 0.02, side * (kerb + 0.03), top, [-side * 0.8, 0.6]);
      kerbs.add(road.path, stops, side * (kerb + 0.03), top, side * (kerb + 0.22), top, [0, 1]);
      walks.add(road.path, stops, side * (kerb + 0.22), top, side * walk, top, [0, 1]);
      walks.add(road.path, stops, side * walk, top, side * (walk + 0.4), () => -0.03, [side * 0.45, 0.9]);
    }
  }
  const b = new Builder();
  for (const node of town.nodes) {
    if (node.roads.length === 1) b.disc(node.x, node.z, RING, FLAT);
    else if (node.roads.length > 2) b.fan(node.x, node.z, junctionOutline(node, town.roads, (r) => PROFILES[r.cls].walk, node.radius + 3.5, 2.5), FLAT);
  }
  return { walks: walks.build(), corners: b.build(), kerbs: kerbs.build() };
}

/** Sound walls on the highway's verges and the jersey barrier down its median. */
/** The walls of one kind. Texture runs along the wall in metres, and up it from 0 at the ground to 1. */
export function wallGeometry(town: Town, kind: Wall['kind']): THREE.BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const wall of town.walls) {
    if (wall.kind !== kind) continue;
    const profile = wall.kind === 'sound'
      ? [[-0.15, 0], [-0.15, wall.height], [0.15, wall.height], [0.15, 0]]
      : [[-0.35, 0], [-0.12, 0.3], [-0.1, wall.height], [0.1, wall.height], [0.12, 0.3], [0.35, 0]];
    const p = wall.path;
    let previous = -1;
    for (let i = 0; i < p.cum.length; i++) {
      const q = sampleAt(p, p.cum[i]!);
      const rx = -q.tz, rz = q.tx;
      const first = position.length / 3;
      for (const [a, y] of profile) {
        position.push(q.x + rx * a!, y!, q.z + rz * a!);
        uv.push(p.cum[i]!, y! / wall.height);
      }
      if (previous >= 0) {
        for (let k = 0; k < profile.length - 1; k++) {
          index.push(previous + k, previous + k + 1, first + k + 1, previous + k, first + k + 1, first + k);
        }
      }
      previous = first;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

/** A rounded shrub of three lumpy mounds, about a metre across, sitting on y = 0.
 * Darker toward the ground, through vertex colours the instance colour multiplies. */
export function shrubGeometry(detail = 1): THREE.BufferGeometry {
  const mounds = ([[0, 0.38, 0, 0.45], [-0.26, 0.27, 0.11, 0.32], [0.27, 0.29, -0.07, 0.34]] as const).map(([x, y, z, r]) => {
    // Welded, so the lumps displace shared corners and the normals come out smooth.
    const mound = mergeVertices(new THREE.IcosahedronGeometry(r, detail).deleteAttribute('uv').deleteAttribute('normal'));
    const p = mound.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      const lump = 1 + 0.13 * Math.sin(px * 17.1 + pz * 5.3) * Math.cos(py * 13.7 + px * 3.1);
      p.setXYZ(i, px * lump + x, Math.max(py * lump * 0.85 + y, 0), pz * lump + z);
    }
    return mound;
  });
  const shrub = mergeGeometries(mounds)!;
  shrub.computeVertexNormals();
  const p = shrub.attributes.position!;
  const colour = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) colour.fill(0.55 + 0.45 * Math.min(1, p.getY(i) / 0.8), i * 3, i * 3 + 3);
  shrub.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  return shrub;
}
