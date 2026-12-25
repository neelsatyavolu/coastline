/**
 * Builds small buildings out of boxes, roofs and windows. Every vertex says what it is made
 * of (`aPart`) and where it is on its face in metres (`aFace`), and one material draws them all.
 */
import * as THREE from 'three';
import { bindAtmosphere, hazed } from '../../world/atmosphere';
import { lens } from '../../world/conditions/lens';

/** What a surface is made of; the numbers are read by the shader below. */
export const PART = {
  plain: 0, siding: 1, shingle: 2, glass: 3, door: 4, brick: 5, garage: 6, concrete: 7, lamp: 8, stucco: 9, curtain: 10, sign: 11, fabric: 12, steel: 13, shop: 14, poster: 15,
} as const;
export type Part = (typeof PART)[keyof typeof PART];
export type Side = 'front' | 'back' | 'left' | 'right';

type P3 = readonly [number, number, number];
const TRIM = 0xf1efe8;

export class Builder {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly colour: number[] = [];
  private readonly face: number[] = [];
  private readonly part: number[] = [];
  private readonly tint = new THREE.Color();
  /** -1 builds the mirror image, with faces still wound outward. */
  constructor(private readonly flip: 1 | -1 = 1) {}

  /** A flat polygon, its corners anticlockwise from outside, with face coordinates per corner. */
  poly(points: readonly P3[], part: Part, colour = 0xffffff, uv?: readonly (readonly [number, number])[]) {
    const pts = points.map(([x, y, z]) => new THREE.Vector3(x * this.flip, y, z));
    const order = pts.map((_, i) => i);
    if (this.flip < 0) order.reverse();
    const n = new THREE.Vector3().crossVectors(
      pts[order[1]!]!.clone().sub(pts[order[0]!]!), pts[order[2]!]!.clone().sub(pts[order[0]!]!)).normalize();
    this.tint.setHex(colour);
    for (let i = 1; i < order.length - 1; i++) {
      for (const k of [order[0]!, order[i]!, order[i + 1]!]) {
        const p = pts[k]!;
        this.position.push(p.x, p.y, p.z);
        this.normal.push(n.x, n.y, n.z);
        this.colour.push(this.tint.r, this.tint.g, this.tint.b);
        const [u, v] = uv?.[k] ?? (Math.abs(n.y) > 0.8 ? [points[k]![0], points[k]![2]]
          : Math.abs(n.x) > Math.abs(n.z) ? [points[k]![2], points[k]![1]] : [points[k]![0], points[k]![1]]);
        this.face.push(u, v);
        this.part.push(part);
      }
    }
  }

  /** A box; leave faces out by naming those to keep (x and X are the left and right, y and Y the bottom and top). */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, part: Part = PART.plain, colour = 0xffffff, faces = 'xXYzZ') {
    if (faces.includes('x')) this.poly([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], part, colour);
    if (faces.includes('X')) this.poly([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], part, colour);
    if (faces.includes('z')) this.poly([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], part, colour);
    if (faces.includes('Z')) this.poly([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], part, colour);
    if (faces.includes('Y')) this.poly([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], part, colour);
    if (faces.includes('y')) this.poly([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], part, colour);
  }

  /** A gable roof with eaves and barge boards; `ridge` is the axis it runs along. */
  gable(x0: number, x1: number, z0: number, z1: number, y: number, rise: number, ridge: 'x' | 'z', wall: Part = PART.siding, over = 0.5) {
    // Worked out with the ridge along x, then turned.
    const at = (a: number, h: number, b: number): P3 => (ridge === 'x' ? [a, h, b] : [b, h, a]);
    const turn = ridge === 'x' ? (p: P3[]) => p : (p: P3[]) => p.reverse();
    const [a0, a1, b0, b1] = ridge === 'x' ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
    const mid = (b0 + b1) / 2, half = (b1 - b0) / 2, slope = rise / half;
    const low = y - over * slope, top = y + rise, thick = 0.16;
    this.poly(turn([at(a0, y, b1), at(a0, top, mid), at(a0, y, b0)]), wall);
    this.poly(turn([at(a1, y, b0), at(a1, top, mid), at(a1, y, b1)]), wall);
    const e0 = a0 - over * 0.7, e1 = a1 + over * 0.7;
    const run = Math.hypot(half + over, rise + over * slope);
    for (const s of [1, -1]) {
      const b = s > 0 ? b1 + over : b0 - over;
      const pts: P3[] = [at(e0, low + thick, b), at(e1, low + thick, b), at(e1, top + thick, mid), at(e0, top + thick, mid)];
      const uv = [[e0, 0], [e1, 0], [e1, run], [e0, run]] as [number, number][];
      const under: P3[] = [at(e0, top, mid), at(e1, top, mid), at(e1, low, b), at(e0, low, b)];
      const eave: P3[] = [at(e0, low, b), at(e1, low, b), at(e1, low + thick, b), at(e0, low + thick, b)];
      const wind = (p: P3[]) => turn(s > 0 ? p : p.slice().reverse());
      const uvs = (s > 0) === (ridge === 'x') ? uv : uv.slice().reverse();
      this.poly(wind(pts), PART.shingle, 0xffffff, uvs);
      this.poly(wind(under), PART.plain, 0xd8d4ca);
      this.poly(wind(eave), PART.plain, TRIM);
      for (const [e, out] of [[e0, -1], [e1, 1]] as const) {
        const barge: P3[] = [at(e, low, b), at(e, low + thick, b), at(e, top + thick, mid), at(e, top, mid)];
        this.poly(turn((out > 0) === (s > 0) ? barge.slice().reverse() : barge), PART.plain, TRIM);
      }
    }
  }

  /** A hipped roof, sloping in from all four sides. */
  hip(x0: number, x1: number, z0: number, z1: number, y: number, rise: number, over = 0.55) {
    const X0 = x0 - over, X1 = x1 + over, Z0 = z0 - over, Z1 = z1 + over, t = 0.16;
    const run = Math.min(X1 - X0, Z1 - Z0) / 2;
    const alongX = X1 - X0 >= Z1 - Z0;
    const mz = (Z0 + Z1) / 2, mx = (X0 + X1) / 2;
    const a: P3 = alongX ? [X0 + run, y + rise, mz] : [mx, y + rise, Z0 + run];
    const b: P3 = alongX ? [X1 - run, y + rise, mz] : [mx, y + rise, Z1 - run];
    const Y = y + t;
    const slope = Math.hypot(run, rise);
    const c = (p: readonly P3[], axis: 0 | 2) => this.poly(p, PART.shingle, 0xffffff,
      p.map((q) => [q[axis], q[1] > Y + 0.01 ? slope : 0] as const));
    c(alongX ? [[X0, Y, Z1], [X1, Y, Z1], b, a] : [[X0, Y, Z1], [X1, Y, Z1], b], 0);
    c(alongX ? [[X1, Y, Z0], [X0, Y, Z0], a, b] : [[X1, Y, Z0], [X0, Y, Z0], a], 0);
    c(alongX ? [[X0, Y, Z0], [X0, Y, Z1], a] : [[X0, Y, Z0], [X0, Y, Z1], b, a], 2);
    c(alongX ? [[X1, Y, Z1], [X1, Y, Z0], b] : [[X1, Y, Z1], [X1, Y, Z0], a, b], 2);
    this.box(X0, X1, y - 0.06, Y, Z0, Z1, PART.plain, TRIM, 'xXyzZ');
  }

  /** Puts a rectangle on a wall, `out` metres proud of it. `u` runs left to right as seen from outside. */
  private onWall(side: Side, plane: number, u0: number, u1: number, y0: number, y1: number, out: number): P3[] {
    if (side === 'front') return [[u0, y0, plane + out], [u1, y0, plane + out], [u1, y1, plane + out], [u0, y1, plane + out]];
    if (side === 'back') return [[u1, y0, plane - out], [u0, y0, plane - out], [u0, y1, plane - out], [u1, y1, plane - out]];
    if (side === 'right') return [[plane + out, y0, u1], [plane + out, y0, u0], [plane + out, y1, u0], [plane + out, y1, u1]];
    return [[plane - out, y0, u0], [plane - out, y0, u1], [plane - out, y1, u1], [plane - out, y1, u0]];
  }

  /** A block standing out from a wall. */
  slab(side: Side, plane: number, u0: number, u1: number, y0: number, y1: number, out: number, part: Part = PART.plain, colour = TRIM) {
    if (side === 'front') this.box(u0, u1, y0, y1, plane, plane + out, part, colour, 'xXyYZ');
    else if (side === 'back') this.box(u0, u1, y0, y1, plane - out, plane, part, colour, 'xXyYz');
    else if (side === 'right') this.box(plane, plane + out, y0, y1, u0, u1, part, colour, 'XyYzZ');
    else this.box(plane - out, plane, y0, y1, u0, u1, part, colour, 'xyYzZ');
  }

  panel(side: Side, plane: number, u0: number, u1: number, y0: number, y1: number, out: number, part: Part, colour = 0xffffff) {
    const w = u1 - u0, h = y1 - y0;
    this.poly(this.onWall(side, plane, u0, u1, y0, y1, out), part, colour, [[0, 0], [w, 0], [w, h], [0, h]]);
  }

  /** A framed window with glazing bars, a sill and optional shutters. */
  window(side: Side, plane: number, u: number, y: number, w = 1.3, h = 1.35, shutters = 0) {
    const u0 = u - w / 2, u1 = u + w / 2, f = 0.1;
    this.slab(side, plane, u0 - f, u1 + f, y - f, y + h + f, 0.05);
    this.panel(side, plane, u0, u1, y, y + h, 0.056, PART.glass);
    const cols = Math.max(1, Math.round(w / 0.8));
    for (let k = 1; k < cols; k++) {
      const c = u0 + (w * k) / cols;
      this.panel(side, plane, c - 0.028, c + 0.028, y, y + h, 0.066, PART.plain, TRIM);
    }
    this.panel(side, plane, u0, u1, y + h / 2 - 0.028, y + h / 2 + 0.028, 0.066, PART.plain, TRIM);
    this.slab(side, plane, u0 - 0.18, u1 + 0.18, y - f - 0.07, y - f, 0.13);
    if (shutters) for (const e of [u0 - 0.36, u1 + 0.36]) this.slab(side, plane, e - 0.22, e + 0.22, y - 0.05, y + h + 0.05, 0.045, PART.plain, shutters);
  }

  /** A lit sign board: its face coordinates run 0 to 1 across one cell of the sign atlas. */
  sign(side: Side, plane: number, u0: number, u1: number, y0: number, y1: number, out: number) {
    this.slab(side, plane, u0 - 0.06, u1 + 0.06, y0 - 0.06, y1 + 0.06, out, PART.plain, 0x26292b);
    this.poly(this.onWall(side, plane, u0, u1, y0, y1, out + 0.01), PART.sign, 0xffffff, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }

  /** A front door with its frame, a lamp beside it and a step. */
  door(side: Side, plane: number, u: number, y = 0.2, lamp = true) {
    this.slab(side, plane, u - 0.66, u + 0.66, y, y + 2.36, 0.05);
    this.panel(side, plane, u - 0.5, u + 0.5, y, y + 2.15, 0.058, PART.door);
    if (lamp) this.slab(side, plane, u + 0.8, u + 0.95, y + 1.65, y + 1.95, 0.14, PART.lamp, 0xfff0d0);
  }

  /** A sectional garage door. */
  garage(side: Side, plane: number, u: number, w = 4.6) {
    this.slab(side, plane, u - w / 2 - 0.14, u + w / 2 + 0.14, 0, 2.44, 0.05);
    this.panel(side, plane, u - w / 2, u + w / 2, 0.02, 2.3, 0.058, PART.garage, 0xeeebe4);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colour, 3));
    g.setAttribute('aFace', new THREE.Float32BufferAttribute(this.face, 2));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    return g;
  }
}

/** Per-instance attributes the material reads: wall and roof colours, and a seed for doors, curtains and lit rooms. */
export const LIVERY = { aWall: 3, aRoof: 3, aSeed: 1 } as const;

const hex = new THREE.Color();
export function livery(wall: number, roof: number, seed: number): number[] {
  hex.setHex(wall);
  const w = [hex.r, hex.g, hex.b];
  hex.setHex(roof);
  return [...w, hex.r, hex.g, hex.b, seed];
}

/** Draws everything a `Builder` makes. `signs` is the texture for `PART.sign` faces, whose face coordinates are its UVs. */
export function partsMaterial(signs?: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors: true });
  material.onBeforeCompile = (shader) => {
    bindAtmosphere(shader.uniforms);
    shader.uniforms.uNightCity = lens.uCity;
    if (signs) shader.uniforms.uSigns = { value: signs };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 aWall;
      attribute vec3 aRoof;
      attribute float aSeed;
      attribute float aPart;
      attribute vec2 aFace;
      varying vec3 vWall;
      varying vec3 vRoof;
      varying vec2 vFace;
      varying vec3 vPart;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      vWall = aWall;
      vRoof = aRoof;
      vFace = aFace;
      vPart = vec3(aPart, aSeed, position.y);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWall;
      varying vec3 vRoof;
      varying vec2 vFace;
      varying vec3 vPart;
      uniform float uNightCity;
      ${signs ? 'uniform sampler2D uSigns;' : ''}
      float partHash(vec2 p) {
        vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      /** Lines of width w every 1 unit, evening out to the share they cover before they shimmer. \`aa\` is the pixel's size. */
      float seams(float u, float w, float aa) {
        float d = abs(fract(u - 0.5) - 0.5);
        return mix(1.0 - smoothstep(w, w + aa, d), 2.0 * w, smoothstep(0.14, 0.42, aa));
      }
      float seams(float u, float w) { return seams(u, w, fwidth(u)); }`).replace('#include <color_fragment>', `#include <color_fragment>
      int part = int(floor(vPart.x + 0.5));
      float seed = vPart.y;
      float partRough = 0.85;
      vec3 partGlow = vec3(0.0);
      if (part == ${PART.siding}) {
        diffuseColor.rgb = vWall * (0.97 - 0.2 * seams(vFace.y / 0.2, 0.09));
      } else if (part == ${PART.stucco}) {
        diffuseColor.rgb = vWall * (0.92 + 0.1 * partHash(floor(vFace * 14.0)) * (1.0 - smoothstep(0.02, 0.1, fwidth(vFace.x))));
        partRough = 0.95;
      } else if (part == ${PART.shingle}) {
        float row = vFace.y / 0.28;
        float tab = vFace.x / 0.42 + 0.5 * mod(floor(row), 2.0);
        float fade = 1.0 - smoothstep(0.14, 0.42, fwidth(row));
        float each = partHash(vec2(floor(tab), floor(row)) + seed);
        diffuseColor.rgb = vRoof * (0.86 + 0.26 * mix(0.5, each, fade)) * (1.0 - 0.3 * seams(row, 0.07)) * (1.0 - 0.16 * seams(tab, 0.05, max(fwidth(vFace.x) / 0.42, 0.5 * fwidth(row))));
        partRough = 0.93;
      } else if (part == ${PART.brick}) {
        float row = vFace.y / 0.085;
        float col = vFace.x / 0.24 + 0.5 * mod(floor(row), 2.0);
        float fade = 1.0 - smoothstep(0.14, 0.42, fwidth(row));
        vec3 clay = mix(vec3(0.36, 0.17, 0.12), vec3(0.5, 0.27, 0.19), mix(0.5, partHash(vec2(floor(col), floor(row))), fade));
        diffuseColor.rgb = mix(clay, vec3(0.6, 0.56, 0.5), 0.75 * max(seams(row, 0.08), seams(col, 0.035, max(fwidth(vFace.x) / 0.24, 0.5 * fwidth(row))))) * vColor.rgb;
        partRough = 0.92;
      } else if (part == ${PART.glass}) {
        float lit = step(0.52, partHash(vec2(seed * 7.0 + floor(vPart.z / 2.9), floor(seed * 91.0))));
        float drapes = smoothstep(0.0, 0.03, abs(vFace.x - 0.65) - 0.42);
        diffuseColor.rgb = mix(vec3(0.028, 0.04, 0.05), vec3(0.34, 0.32, 0.28), drapes * 0.5);
        partGlow = vec3(1.0, 0.68, 0.36) * lit * (0.55 + 0.45 * drapes) * 1.1 * smoothstep(0.05, 0.6, uNightCity);
        partRough = 0.07;
      } else if (part == ${PART.shop}) {
        // Shop windows: shelves and light a little way behind the glass.
        float goods = partHash(vec2(floor(vFace.x / 0.28), floor(vFace.y / 0.42) + floor(seed * 37.0)));
        float shelf = step(0.12, fract(vFace.y / 0.42));
        float after = smoothstep(0.05, 0.6, uNightCity);
        // By day the glass is darker than the street and little shows through it; far off the goods run together.
        float seen = shelf * mix(0.45, step(0.35, goods), 1.0 - smoothstep(0.08, 0.3, fwidth(vFace.x)));
        vec3 stock = mix(vec3(0.05, 0.07, 0.08), vec3(0.5 * goods, 0.32, 0.6 * (1.0 - goods)) * 0.4, seen * mix(0.22, 1.0, after));
        diffuseColor.rgb = stock;
        partGlow = (vec3(0.95, 0.8, 0.6) * 0.4 + stock) * (0.03 + 0.52 * after);
        partRough = 0.08;
      } else if (part == ${PART.door}) {
        vec3 paints = seed < 0.25 ? vec3(0.33, 0.06, 0.05) : seed < 0.5 ? vec3(0.05, 0.12, 0.2) : seed < 0.75 ? vec3(0.22, 0.11, 0.05) : vec3(0.06, 0.16, 0.11);
        vec2 cell = vec2(fract(vFace.x / 0.5), fract((vFace.y - 0.12) / 0.68));
        float inset = step(0.16, cell.x) * step(cell.x, 0.84) * step(0.12, cell.y) * step(cell.y, 0.86);
        diffuseColor.rgb = paints * (1.0 - 0.28 * inset);
        partRough = 0.45;
      } else if (part == ${PART.garage}) {
        vec2 p = vec2(vFace.x / 1.15, vFace.y / 0.575);
        float inset = step(0.1, fract(p.x)) * step(fract(p.x), 0.9) * step(0.16, fract(p.y)) * step(fract(p.y), 0.84);
        diffuseColor.rgb = vColor.rgb * (1.0 - 0.1 * inset) * (1.0 - 0.4 * seams(p.y, 0.02));
        partRough = 0.6;
      } else if (part == ${PART.concrete}) {
        diffuseColor.rgb = vColor.rgb * (0.9 + 0.14 * partHash(floor(vFace * 9.0)) * (1.0 - smoothstep(0.03, 0.15, fwidth(vFace.x)))) * (1.0 - 0.2 * seams(vFace.x / 1.5, 0.008));
      } else if (part == ${PART.fabric}) {
        float stripe = step(0.5, fract(vFace.x / 0.9));
        diffuseColor.rgb = mix(vRoof, vec3(0.85, 0.83, 0.78), stripe * step(0.4, fract(seed * 5.3)));
        partRough = 0.95;
      } else if (part == ${PART.steel}) {
        partRough = 0.38;
      } else if (part == ${PART.poster}) {
        // An advertisement, 1.1 by 1.8 m: a sun over hills, a product, and lines of lettering.
        vec2 p = vFace / vec2(1.1, 1.8);
        vec3 tone = 0.5 + 0.45 * cos(6.2832 * (seed * 3.7 + vec3(0.0, 0.33, 0.6)));
        vec3 art = mix(vec3(0.92, 0.85, 0.7), tone, smoothstep(0.25, 1.0, p.y));
        art = mix(art, vec3(1.0, 0.93, 0.78), step(length((p - vec2(0.3 + 0.4 * seed, 0.72)) * vec2(1.1, 1.8)), 0.2));
        art = mix(art, tone.zxy * 0.4, step(p.y, 0.42 + 0.09 * sin(p.x * 5.0 + seed * 20.0)));
        art = mix(art, vec3(0.95), step(p.y, 0.24));
        float row = floor(p.y / 0.06);
        float words = step(0.35, fract(p.y / 0.06)) * step(0.1, p.x) * step(p.x, 0.9 - 0.4 * partHash(vec2(row, seed))) * step(0.06, p.y) * step(p.y, 0.24);
        art = mix(art, tone.zxy * 0.3, words);
        float edge = step(0.04, p.x) * step(p.x, 0.96) * step(0.025, p.y) * step(p.y, 0.975);
        diffuseColor.rgb = mix(vec3(0.03), art, edge) * (1.0 - 0.6 * smoothstep(0.05, 0.6, uNightCity));
        partGlow = art * edge * 0.3 * smoothstep(0.05, 0.6, uNightCity);
        partRough = 0.25;
      } else if (part == ${PART.lamp}) {
        partGlow = vColor.rgb * 2.6 * smoothstep(0.1, 0.8, uNightCity);
      } ${signs ? `else if (part == ${PART.sign}) {
        // The whole part of the seed picks the cell.
        float cell = floor(seed);
        vec3 board = texture(uSigns, (vec2(mod(cell, 4.0), 7.0 - floor(cell / 4.0)) + clamp(vFace, 0.01, 0.99)) / vec2(4.0, 8.0)).rgb;
        // Lit from inside at night, so a lamp on its face adds little.
        float after = smoothstep(0.05, 0.6, uNightCity);
        diffuseColor.rgb = board * (1.0 - 0.75 * after);
        partGlow = board * (0.12 + 0.24 * after);
        partRough = 0.4;
      }` : ''}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n      roughnessFactor = partRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n      totalEmissiveRadiance += partGlow;');
  };
  material.customProgramCacheKey = () => (signs ? 'town-parts-signs' : 'town-parts');
  return hazed(material);
}
