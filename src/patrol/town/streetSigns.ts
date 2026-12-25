/** Green street-name blades on a post at each junction: one blade along each street, named for it. */
import * as THREE from 'three';
import { hazed } from '../../world/atmosphere';
import { PROFILES, type Town } from './layout';
import { sampleAt } from './path';
import { phases } from './signals';

const COLUMNS = 4;
const ROWS = 32;
const CELL_W = 512;
const CELL_H = 64;
const BLADE_W = 2.3;
const BLADE_H = 0.3;
const POST = 3.1;
/** Guide-sign green, as on the interface. */
const GREEN = '#0f5e49';

type Put = ((x: number, y: number, z: number, w?: number, h?: number, d?: number, yaw?: number, colour?: number) => void)
  & { mesh: THREE.InstancedMesh };
type Instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number, shadow?: boolean) => Put;

const FONT = '600 44px "Barlow Semi Condensed", "Arial Narrow", sans-serif';

function atlas(names: readonly string[]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = CELL_W * COLUMNS;
  canvas.height = CELL_H * ROWS;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas for the street signs.');
  const draw = () => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = FONT;
    names.forEach((name, i) => {
      const x = (i % COLUMNS) * CELL_W, y = Math.floor(i / COLUMNS) * CELL_H;
      ctx.fillStyle = GREEN;
      ctx.fillRect(x, y, CELL_W, CELL_H);
      ctx.strokeStyle = '#f1f4f0';
      ctx.lineWidth = 3;
      ctx.strokeRect(x + 5, y + 5, CELL_W - 10, CELL_H - 10);
      ctx.fillStyle = '#f1f4f0';
      ctx.fillText(name, x + CELL_W / 2, y + CELL_H / 2 + 2, CELL_W - 40);
    });
  };
  draw();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  // The lettering may still be loading: letter the blades again in it once it arrives.
  if (!document.fonts.check(FONT)) {
    document.fonts.load(FONT).then(() => {
      draw();
      map.needsUpdate = true;
    }, (error: unknown) => console.warn('The street sign lettering did not load; using the fallback face.', error));
  }
  return map;
}

/** A plane whose instances each show one cell of the atlas, chosen by `aCell`. */
function bladeMaterial(map: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.55 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute vec2 aCell;`).replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = (uv + aCell) * vec2(${(1 / COLUMNS).toFixed(4)}, ${(1 / ROWS).toFixed(5)});`);
  };
  return hazed(material);
}

export function streetSigns(t: Town, instanced: Instanced): void {
  const names = [...new Set(t.roads.filter((r) => r.cls !== 'highway').map((r) => r.name))].slice(0, COLUMNS * ROWS);
  const cellOf = new Map(names.map((n, i) => [n, [i % COLUMNS, ROWS - 1 - Math.floor(i / COLUMNS)] as const]));
  interface Blade { x: number; y: number; z: number; yaw: number; cell: readonly [number, number] }
  const blades: Blade[] = [];
  const posts: { x: number; z: number }[] = [];
  for (const node of t.nodes) {
    if (node.roads.length < 3) continue;
    const roads = node.roads.map((id) => t.roads[id]!);
    if (roads.some((r) => r.cls === 'highway')) continue;
    // The quietest street's corner carries the post; its blade and the first cross street's above it.
    const first = roads.reduce((a, b) => (PROFILES[b.cls].rank < PROFILES[a.cls].rank ? b : a));
    const cross = roads.find((r) => r.name !== first.name);
    if (!cross || !cellOf.has(first.name) || !cellOf.has(cross.name)) continue;
    const arriving = first.to === node.id;
    const setback = node.radius - (phases(node.id) ? 6 : 4);
    const p = sampleAt(first.path, Math.max(0, Math.min(first.path.length, arriving ? first.path.length - setback : setback)));
    const tx = arriving ? p.tx : -p.tx, tz = arriving ? p.tz : -p.tz;
    const out = PROFILES[first.cls].walk - 0.5;
    const x = p.x - tz * out, z = p.z + tx * out;
    posts.push({ x, z });
    const along = (road: typeof first) => {
      const end = road.to === node.id ? road.path.length : 0;
      const q = sampleAt(road.path, end === 0 ? 1 : end - 1);
      return Math.atan2(q.tz, -q.tx);
    };
    blades.push({ x, y: POST - 0.25, z, yaw: along(first), cell: cellOf.get(first.name)! });
    blades.push({ x, y: POST + 0.1, z, yaw: along(cross), cell: cellOf.get(cross.name)! });
  }
  const steel = hazed(new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.5 }));
  const poles = instanced(new THREE.BoxGeometry().translate(0, 0.5, 0), steel, posts.length);
  for (const post of posts) poles(post.x, 0, post.z, 0.07, POST + 0.3, 0.07);
  poles.mesh.instanceMatrix.needsUpdate = true;

  // Two faces back to back for each blade, so it reads from both directions.
  const plane = new THREE.PlaneGeometry(BLADE_W, BLADE_H);
  const cells = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, blades.length * 2) * 2), 2);
  plane.setAttribute('aCell', cells);
  const faces = instanced(plane, bladeMaterial(atlas(names)), blades.length * 2);
  for (const blade of blades) {
    for (const turn of [0, Math.PI]) {
      cells.setXY(faces.mesh.count, blade.cell[0], blade.cell[1]);
      faces(blade.x, blade.y, blade.z, 1, 1, 1, blade.yaw + turn);
    }
  }
  cells.needsUpdate = true;
  faces.mesh.instanceMatrix.needsUpdate = true;
}
