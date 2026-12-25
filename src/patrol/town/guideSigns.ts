/** Overhead signs on the highways, naming the next street and how far off it is. */
import * as THREE from 'three';
import { paintedTexture } from '../../challenges/signs';
import { hazed } from '../../world/atmosphere';
import type { Town } from './layout';
import { headingOf, sampleAt } from './path';
import type { Instanced } from './rings';

/** How far before the junction they stand, m, and the words for it. */
const STANDS = [[402, '1/4 MILE'], [150, 'NEXT RIGHT']] as const;
/** A stretch between junctions must be this much longer than that to have one. */
const SPARE = 60;
const CELL_W = 1024;
const CELL_H = 288;
const PANEL_W = 8.6;
const PANEL_H = PANEL_W * CELL_H / CELL_W;
/** Between the shoulder and the sound wall. */
const POST_OUT = 15.05;
/** The middle of the sign, over the two right-hand lanes, and the height of its foot. */
const MIDDLE = 8;
const FOOT = 5.7;
/** Guide-sign green, as on the interface. */
const GREEN = '#0f5e49';
const FACE = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';

export interface GuideSign {
  readonly x: number; readonly z: number;
  /** The way the traffic that reads it is going. */
  readonly heading: number;
  readonly name: string;
  readonly stand: number;
}

/** Where they go: before each junction with a named street, on both ways in. */
export function guideStands(t: Town): readonly GuideSign[] {
  const signs: GuideSign[] = [];
  for (const road of t.roads) {
    if (road.cls !== 'highway') continue;
    for (const way of [1, -1] as const) {
      const node = t.nodes[way > 0 ? road.to : road.from]!;
      const cross = node.roads.map((id) => t.roads[id]!).find((r) => r.cls !== 'highway');
      if (!cross) continue;
      STANDS.forEach(([before], stand) => {
        const back = before + node.radius;
        if (road.path.length < back + SPARE) return;
        const p = sampleAt(road.path, way > 0 ? road.path.length - back : back);
        signs.push({ x: p.x, z: p.z, heading: headingOf(p.tx * way, p.tz * way), name: cross.name, stand });
      });
    }
  }
  return signs;
}

function letter(ctx: CanvasRenderingContext2D, names: readonly string[]): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  names.forEach((name, row) => STANDS.forEach(([, words], column) => {
    const x = column * CELL_W, y = row * CELL_H;
    ctx.fillStyle = GREEN;
    ctx.fillRect(x, y, CELL_W, CELL_H);
    ctx.strokeStyle = '#f1f4f0';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.roundRect(x + 14, y + 14, CELL_W - 28, CELL_H - 28, 26);
    ctx.stroke();
    ctx.fillStyle = '#f1f4f0';
    ctx.font = `600 136px ${FACE}`;
    ctx.fillText(name, x + CELL_W / 2, y + 108, CELL_W - 110);
    ctx.font = `600 70px ${FACE}`;
    ctx.fillText(words, x + CELL_W / 2, y + 222);
  }));
}

export function guideSigns(t: Town, instanced: Instanced): void {
  const signs = guideStands(t);
  const names = [...new Set(signs.map((s) => s.name))];
  if (!names.length) return;
  const map = paintedTexture(CELL_W * STANDS.length, CELL_H * names.length, (ctx) => letter(ctx, names));
  map.anisotropy = 8;
  // Bright enough to read after dark, as reflective sheeting is.
  const face = new THREE.MeshStandardMaterial({ map, roughness: 0.5, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.07 });
  face.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vMapUv = vEmissiveMapUv = (uv + aCell) / vec2(${STANDS.length.toFixed(1)}, ${names.length.toFixed(1)});`);
  };
  const faces = instanced(new THREE.PlaneGeometry(PANEL_W, PANEL_H), hazed(face), { reach: 900, extras: { aCell: 2 } });
  const steel = instanced(new THREE.BoxGeometry().translate(0, 0.5, 0), hazed(new THREE.MeshStandardMaterial({ color: 0x8b9195, roughness: 0.5, metalness: 0.3 })), { reach: 900, shadow: true });
  for (const { x, z, heading, name, stand } of signs) {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    // `out` to the right of the way the traffic goes, `on` further along it.
    const bar = (out: number, on: number, y: number, w: number, h: number, d: number) =>
      steel(x + cos * out + sin * on, y, z + sin * out - cos * on, w, h, d, -heading);
    const top = FOOT + PANEL_H;
    const inner = MIDDLE - PANEL_W / 2;
    bar(POST_OUT, 0.35, 0, 0.42, top + 0.2, 0.42);
    for (const y of [FOOT + 0.45, top - 0.55]) bar((POST_OUT + inner) / 2, 0.35, y, POST_OUT - inner, 0.2, 0.2);
    for (const out of [inner + 0.6, MIDDLE, MIDDLE + PANEL_W / 2 - 0.6]) bar(out, 0.16, FOOT, 0.12, PANEL_H, 0.12);
    bar(MIDDLE, 0.06, FOOT - 0.05, PANEL_W + 0.1, PANEL_H + 0.1, 0.06);
    faces(x + cos * MIDDLE, FOOT + PANEL_H / 2, z + sin * MIDDLE, 1, 1, 1, -heading, undefined, [stand, names.length - 1 - names.indexOf(name)]);
  }
}
