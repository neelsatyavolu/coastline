/**
 * Cattle, horses and sheep, all standing with the shoulders at the same pivot
 * (y 1.0, z 0.5) so one shader can dip any of their heads. They face +Z.
 */
import * as THREE from 'three';
import { smoothstep } from '../../../core/math';
import type { Kit, Point } from '../kit';
import { Layer, S, type Surface } from '../surfaces';

/** One cross-section of a body: position along it, height, half width, half height. */
type Section = readonly [z: number, y: number, rx: number, ry: number];

function loft(sections: readonly Section[], sides = 12, square = 1): THREE.BufferGeometry {
  // Below 1 the cross-sections fill out towards the flat flanks of a heavy beast.
  const full = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), square);
  const position: number[] = [];
  const index: number[] = [];
  for (const [z, y, rx, ry] of sections) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      position.push(full(Math.cos(a)) * rx, y + full(Math.sin(a)) * ry, z);
    }
  }
  for (let r = 0; r + 1 < sections.length; r++) {
    for (let i = 0; i < sides; i++) {
      const a = r * sides + i;
      const b = r * sides + ((i + 1) % sides);
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const swing = (p: THREE.Vector3): number => smoothstep(0.5, 0.95, p.z);

/** A part that moves with the head. */
const nodding = (kit: Kit, surface: Surface, sections: readonly Section[], sides = 14): void =>
  kit.add(loft(finer(sections, 2), Math.max(sides, 14)), surface, {}, swing);

function leg(kit: Kit, coat: Surface, x: number, z: number, thick: number, knee: number): void {
  // Hind legs break sharply backwards at the hock.
  const bend = z < 0 ? -0.14 : 0.02;
  kit.bar(coat, [x, 0.95, z], [x, knee, z + bend], thick * 1.35, 10, thick * 0.8);
  // A knobbly joint where the two bones meet.
  kit.add(lump([thick * 0.95, thick * 1.1, thick * 1.0]), coat, { at: [x, knee, z + bend] });
  kit.bar(coat, [x, knee, z + bend], [x, 0.09, z], thick * 0.8, 10, thick * 0.62);
  kit.bar(S.charcoal, [x, 0.1, z], [x, 0, z + 0.015], thick * 0.7, 10, thick * 0.9);
}

/** A smooth lump: faceted ones read as toys. */
const lump = (size: Point): THREE.BufferGeometry => new THREE.SphereGeometry(1, 14, 9).scale(...size);

function spot(kit: Kit, surface: Surface, size: Point, at: Point, turn?: Point): void {
  kit.add(lump(size).rotateX(turn?.[0] ?? 0).rotateY(turn?.[1] ?? 0).rotateZ(turn?.[2] ?? 0), surface, { at }, swing);
}

const coat = (colour: number): Surface => ({ ...S.rubber, colour, layer: Layer.plaster, tile: 0.7, roughness: 0.92 });

/** Rounded muscle over the top of a leg, so limbs grow out of the body. */
function haunch(kit: Kit, surface: Surface, x: number, y: number, z: number, size: Point): void {
  kit.add(lump(size), surface, { at: [x, y, z] });
}

/** Adds sections between each pair, so a long neck and its mane bend together. */
function finer(sections: readonly Section[], steps = 3): Section[] {
  const between = sections.slice(1).flatMap((to, i) => {
    const from = sections[i]!;
    return Array.from({ length: steps }, (_, k): Section => {
      const t = (k + 1) / steps;
      const at = (n: 0 | 1 | 2 | 3): number => from[n] + (to[n] - from[n]) * t;
      return [at(0), at(1), at(2), at(3)];
    });
  });
  return [sections[0]!, ...between];
}

export function cow(kit: Kit): void {
  const hide = coat(0x6a3520);
  const pale = coat(0xd9d0bf);
  const nose = coat(0x3a2522);
  // A level back, standing hip bones, a hanging belly and a deep brisket.
  kit.add(loft([
    [-0.98, 1.17, 0.03, 0.05], [-0.94, 1.19, 0.2, 0.22], [-0.83, 1.17, 0.32, 0.32], [-0.66, 1.15, 0.36, 0.34],
    [-0.45, 1.07, 0.33, 0.38], [-0.2, 0.99, 0.39, 0.44], [0.08, 0.98, 0.4, 0.44], [0.3, 1.05, 0.35, 0.39],
    [0.5, 1.07, 0.33, 0.43], [0.68, 1.05, 0.27, 0.39], [0.8, 1.08, 0.18, 0.26], [0.86, 1.1, 0.03, 0.05],
  ], 22, 0.78), hide);
  kit.add(lump([0.19, 0.13, 0.24]), pale, { at: [0, 0.6, -0.42] });
  nodding(kit, hide, [[0.5, 1.2, 0.2, 0.28], [0.76, 1.25, 0.15, 0.23], [0.96, 1.35, 0.12, 0.19], [1.08, 1.42, 0.11, 0.15]], 12);
  // The dewlap swings beneath the neck.
  nodding(kit, hide, [[0.58, 0.9, 0.02, 0.05], [0.76, 0.98, 0.045, 0.17], [0.94, 1.14, 0.035, 0.1], [1.06, 1.3, 0.01, 0.02]]);
  nodding(kit, hide, [
    [0.98, 1.45, 0.11, 0.13], [1.08, 1.46, 0.16, 0.155], [1.2, 1.39, 0.125, 0.135], [1.33, 1.28, 0.088, 0.1],
    [1.42, 1.22, 0.095, 0.088], [1.47, 1.19, 0.04, 0.04],
  ], 12);
  spot(kit, pale, [0.065, 0.035, 0.2], [0, 1.47, 1.23], [0.65, 0, 0]);
  spot(kit, nose, [0.098, 0.078, 0.07], [0, 1.2, 1.435]);
  for (const side of [-1, 1]) {
    spot(kit, hide, [0.13, 0.065, 0.025], [side * 0.23, 1.5, 1.04], [0, side * 0.3, -side * 0.15]);
    kit.add(new THREE.ConeGeometry(0.03, 0.17, 7), S.cream, { at: [side * 0.115, 1.63, 1.06], turn: [0.25, 0, -side * 0.75] }, swing);
    spot(kit, S.black, [0.024, 0.024, 0.024], [side * 0.14, 1.46, 1.17]);
    spot(kit, S.black, [0.017, 0.022, 0.012], [side * 0.045, 1.215, 1.502]);
    haunch(kit, hide, side * 0.21, 0.92, 0.47, [0.14, 0.34, 0.19]);
    haunch(kit, hide, side * 0.2, 1.0, -0.66, [0.17, 0.4, 0.27]);
    haunch(kit, hide, side * 0.22, 1.35, -0.7, [0.1, 0.08, 0.15]);
    leg(kit, hide, side * 0.23, 0.48, 0.088, 0.44);
    leg(kit, hide, side * 0.23, -0.66, 0.095, 0.52);
  }
  kit.bar(hide, [0, 1.42, -0.92], [0, 1.1, -1.04], 0.045, 7, 0.028);
  kit.bar(hide, [0, 1.1, -1.04], [0, 0.55, -1.03], 0.028, 6, 0.018);
  kit.add(lump([0.05, 0.14, 0.05]), nose, { at: [0, 0.45, -1.03] });
}

export function horse(kit: Kit): void {
  const hide = coat(0x4a2412);
  const mane = coat(0x120c08);
  kit.add(loft([
    [-0.82, 1.22, 0.04, 0.06], [-0.76, 1.24, 0.23, 0.26], [-0.5, 1.25, 0.31, 0.34], [-0.12, 1.14, 0.28, 0.31],
    [0.26, 1.16, 0.29, 0.33], [0.55, 1.22, 0.25, 0.36], [0.72, 1.2, 0.12, 0.2], [0.76, 1.2, 0.02, 0.03],
  ], 20), hide);
  nodding(kit, hide, finer([[0.45, 1.3, 0.17, 0.28], [0.72, 1.58, 0.11, 0.21], [0.95, 1.84, 0.085, 0.15]]));
  nodding(kit, hide, [[0.88, 1.9, 0.09, 0.14], [1.06, 1.87, 0.11, 0.14], [1.27, 1.67, 0.062, 0.085], [1.4, 1.55, 0.06, 0.065], [1.43, 1.53, 0.02, 0.02]]);
  nodding(kit, mane, finer([[0.42, 1.5, 0.03, 0.1], [0.68, 1.76, 0.035, 0.12], [0.92, 1.96, 0.03, 0.08], [1.08, 1.98, 0.015, 0.03]]), 5);
  for (const side of [-1, 1]) {
    kit.add(new THREE.ConeGeometry(0.035, 0.15, 5), hide, { at: [side * 0.065, 2.07, 0.97], turn: [0.15, 0, -side * 0.2] }, swing);
    spot(kit, S.black, [0.018, 0.018, 0.018], [side * 0.1, 1.9, 1.1]);
    haunch(kit, hide, side * 0.17, 1.03, 0.47, [0.13, 0.34, 0.18]);
    haunch(kit, hide, side * 0.17, 1.08, -0.53, [0.15, 0.36, 0.25]);
    leg(kit, hide, side * 0.19, 0.48, 0.068, 0.52);
    leg(kit, hide, side * 0.19, -0.56, 0.078, 0.56);
  }
  kit.add(loft([[-1.12, 0.55, 0.02, 0.04], [-1.05, 0.9, 0.09, 0.2], [-0.9, 1.28, 0.07, 0.12], [-0.76, 1.36, 0.04, 0.05]], 7), mane);
}

export function sheep(kit: Kit): void {
  const wool = coat(0xcfc4ac);
  const face = coat(0x241d19);
  kit.add(loft([
    [-0.8, 1.02, 0.08, 0.1], [-0.66, 1.05, 0.38, 0.36], [-0.3, 1.04, 0.47, 0.45], [0.15, 1.04, 0.46, 0.44],
    [0.5, 1.07, 0.38, 0.38], [0.68, 1.08, 0.1, 0.12],
  ], 18), wool);
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4;
    spot(kit, wool, [0.17, 0.15, 0.2], [Math.cos(a) * 0.28, 1.14 + Math.sin(a) * 0.2, -0.62 + i * 0.085]);
  }
  nodding(kit, wool, [[0.5, 1.15, 0.19, 0.22], [0.82, 1.27, 0.13, 0.15], [0.96, 1.33, 0.11, 0.12]]);
  nodding(kit, face, [[0.9, 1.37, 0.11, 0.13], [1.08, 1.34, 0.11, 0.13], [1.27, 1.2, 0.065, 0.075], [1.31, 1.18, 0.02, 0.02]]);
  spot(kit, wool, [0.11, 0.08, 0.1], [0, 1.48, 0.96]);
  for (const side of [-1, 1]) {
    spot(kit, face, [0.14, 0.035, 0.055], [side * 0.18, 1.38, 0.97]);
    leg(kit, face, side * 0.22, 0.4, 0.062, 0.4);
    leg(kit, face, side * 0.22, -0.52, 0.065, 0.42);
  }
}
