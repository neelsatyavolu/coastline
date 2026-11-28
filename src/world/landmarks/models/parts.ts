/** Parts shared between buildings: roofs, openings, fences and furniture. */
import * as THREE from 'three';
import { smoothstep } from '../../../core/math';
import { randomStream } from '../../../core/noise';
import type { Kit, Point } from '../kit';
import { S, type Surface } from '../surfaces';

/**
 * A pitched roof with its ridge along X, sitting on walls `width` by `depth`
 * whose tops are at `eaves`. Includes the gable ends and fascia boards.
 */
export function gableRoof(
  kit: Kit, roof: Surface, wall: Surface, width: number, depth: number, eaves: number, rise: number,
  over = 0.45, trim: Surface = S.white,
): void {
  const half = depth / 2;
  const slope = Math.atan2(rise, half);
  const length = (half + over) / Math.cos(slope);
  for (const side of [-1, 1]) {
    const mid = (length / 2) * Math.cos(slope);
    const y = eaves + rise - (length / 2) * Math.sin(slope) + 0.07;
    kit.block(roof, [width + over * 2, 0.14, length], [0, y, side * mid], [side * slope, 0, 0]);
    kit.fine(() => {
      const edge = eaves - over * Math.tan(slope);
      kit.block(trim, [width + over * 2, 0.16, 0.06], [0, edge + 0.02, side * (half + over)]);
      for (const end of [-1, 1]) {
        kit.block(trim, [0.07, 0.17, length], [end * (width / 2 + over), y - 0.04, side * mid], [side * slope, 0, 0]);
      }
    });
  }
  for (const end of [-1, 1]) {
    const x = end * (width / 2);
    const ring: Point[] = end > 0
      ? [[x, eaves, half], [x, eaves, -half], [x, eaves + rise, 0]]
      : [[x, eaves, -half], [x, eaves, half], [x, eaves + rise, 0]];
    kit.face(wall, ring);
  }
  kit.fine(() => kit.block(trim, [width + over * 2, 0.1, 0.22], [0, eaves + rise + 0.14, 0]));
}

export interface Opening {
  readonly lit?: boolean;
  readonly frame?: Surface;
  readonly columns?: number;
  readonly rows?: number;
  readonly shutters?: Surface;
}

/** A framed window on a wall facing +Z; `at` is the centre of its sill. */
export function windowPane(kit: Kit, at: Point, width: number, height: number, options: Opening = {}): void {
  const [x, y, z] = at;
  const frame = options.frame ?? S.white;
  kit.block(options.lit ? S.lamplit : S.glass, [width, height, 0.05], [x, y + height / 2, z + 0.015]);
  if (options.lit) {
    kit.fine(() => {
      // Drawn curtains and the dark shapes of a room behind the glass.
      for (const side of [-1, 1]) {
        kit.block(S.curtain, [width * 0.2, height, 0.012], [x + side * width * 0.4, y + height / 2, z + 0.045]);
      }
      kit.block(S.interior, [width * 0.46, height * 0.24, 0.01], [x - width * 0.07, y + height * 0.12, z + 0.044]);
      kit.block(S.interior, [width * 0.07, height * 0.34, 0.01], [x + width * 0.2, y + height * 0.2, z + 0.044]);
      kit.block(S.lantern, [width * 0.1, height * 0.1, 0.008], [x + width * 0.2, y + height * 0.42, z + 0.046]);
    });
  }
  const bar = 0.09;
  for (const side of [-1, 1]) {
    kit.block(frame, [bar, height + bar * 2, 0.11], [x + side * (width + bar) / 2, y + height / 2, z + 0.03]);
  }
  kit.block(frame, [width + bar * 2, bar, 0.11], [x, y + height + bar / 2, z + 0.03]);
  kit.block(frame, [width + bar * 2 + 0.12, bar, 0.17], [x, y - bar / 2, z + 0.06]);
  kit.fine(() => {
    const columns = options.columns ?? 2;
    const rows = options.rows ?? 2;
    for (let i = 1; i < columns; i++) kit.block(frame, [0.04, height, 0.07], [x - width / 2 + (i * width) / columns, y + height / 2, z + 0.04]);
    for (let i = 1; i < rows; i++) kit.block(frame, [width, 0.035, 0.07], [x, y + (i * height) / rows, z + 0.04]);
    if (options.shutters) {
      for (const side of [-1, 1]) {
        kit.block(options.shutters, [width * 0.46, height + 0.08, 0.06],
          [x + side * (width * 0.76 + 0.1), y + height / 2, z + 0.03]);
      }
    }
  });
}

export function door(kit: Kit, at: Point, surface: Surface, width = 1.05, height = 2.25): void {
  const [x, y, z] = at;
  kit.box(S.white, [width + 0.22, height + 0.12, 0.08], [x, y, z + 0.01]);
  kit.box(surface, [width, height, 0.07], [x, y, z + 0.045]);
  kit.fine(() => {
    for (const h of [0.35, 1.3]) kit.box(surface, [width * 0.7, 0.65, 0.04], [x, y + h, z + 0.09]);
    kit.ball(S.brass, [0.045, 0.045, 0.045], [x + width * 0.33, y + 1.1, z + 0.12]);
    kit.box(S.charcoal, [0.14, 0.24, 0.12], [x + width / 2 + 0.34, y + 1.75, z + 0.06]);
    kit.box(S.lamplit, [0.09, 0.14, 0.04], [x + width / 2 + 0.34, y + 1.8, z + 0.13]);
  });
}

/** Calls `make` for evenly spaced spots along a line, with the line's heading. */
function along(from: Point, to: Point, spacing: number, make: (p: Point, i: number, n: number) => void): void {
  const length = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const n = Math.max(1, Math.round(length / spacing));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    make([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t], i, n);
  }
}

const raised = (p: Point, y: number): Point => [p[0], p[1] + y, p[2]];

export function picketFence(kit: Kit, from: Point, to: Point, surface: Surface = S.white): void {
  for (const y of [0.3, 0.72]) kit.bar(surface, raised(from, y), raised(to, y), 0.035, 4);
  along(from, to, 1.9, (p) => kit.box(surface, [0.11, 1.05, 0.11], p));
  const yaw = Math.atan2(-(to[2] - from[2]), to[0] - from[0]);
  kit.fine(() => along(from, to, 0.19, (p) => kit.box(surface, [0.08, 0.9, 0.025], raised(p, 0.06), [0, yaw, 0])));
}

/** Split-rail ranch fence. */
export function railFence(kit: Kit, from: Point, to: Point, surface: Surface = S.timberGrey, rails = 3): void {
  const random = randomStream(Math.round(from[0] * 97 + from[2] * 13 + to[0]));
  along(from, to, 2.5, (p) => {
    kit.post(surface, 0.09, 1.2 + random() * 0.14, [p[0], p[1] - 0.1, p[2]], 6, 0.075);
  });
  for (let r = 0; r < rails; r++) {
    const y = 0.35 + r * (0.75 / Math.max(1, rails - 1));
    let last: Point | null = null;
    along(from, to, 2.5, (p) => {
      const next = raised(p, y + (random() - 0.5) * 0.08);
      if (last) kit.bar(surface, last, next, 0.045, 5);
      last = next;
    });
  }
}

/** Deck or gallery railing: posts, a cap rail and slim balusters. */
export function railing(kit: Kit, from: Point, to: Point, surface: Surface = S.timberDark, height = 1.0): void {
  kit.bar(surface, raised(from, height), raised(to, height), 0.045, 5);
  along(from, to, 1.6, (p) => kit.box(surface, [0.09, height, 0.09], p));
  kit.fine(() => {
    kit.bar(surface, raised(from, 0.12), raised(to, 0.12), 0.025, 4);
    along(from, to, 0.16, (p) => kit.box(surface, [0.025, height - 0.1, 0.025], raised(p, 0.1)));
  });
}

export function picnicTable(kit: Kit, at: Point, yaw = 0): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    for (let i = -2; i <= 2; i++) kit.box(S.timber, [1.9, 0.05, 0.14], [0, 0.74, i * 0.155]);
    for (const side of [-1, 1]) {
      for (const z of [0.58, 0.76]) kit.box(S.timber, [1.9, 0.05, 0.15], [0, 0.43, side * z]);
      kit.fine(() => {
        for (const x of [-0.7, 0.7]) {
          kit.bar(S.timberDark, [x, 0, side * 0.82], [x, 0.76, side * 0.2], 0.045, 4);
          kit.bar(S.timberDark, [x, 0.41, 0], [x, 0.41, side * 0.8], 0.035, 4);
        }
      });
    }
  });
}

export function bench(kit: Kit, at: Point, yaw = 0): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    for (const z of [-0.14, 0.02, 0.18]) kit.box(S.timber, [1.75, 0.05, 0.13], [0, 0.45, z]);
    for (const y of [0.66, 0.84]) kit.block(S.timber, [1.75, 0.13, 0.04], [0, y, -0.27 - (y - 0.66) * 0.25], [-0.22, 0, 0]);
    kit.fine(() => {
      for (const x of [-0.76, 0.76]) {
        kit.box(S.charcoal, [0.07, 0.45, 0.45], [x, 0, 0]);
        kit.bar(S.charcoal, [x, 0.42, -0.22], [x, 0.94, -0.35], 0.03, 5);
        kit.bar(S.charcoal, [x, 0.62, -0.25], [x, 0.62, 0.2], 0.025, 5);
      }
    });
  });
}

/**
 * A hand-dressed stone centred on `at`: knocked out of true at each corner, a
 * little narrower on top, and its own shade of warm or cool.
 */
export function ashlar(
  kit: Kit, surface: Surface, size: Point, at: Point, random: () => number, turn?: Point, chip = 0.035,
): void {
  const geometry = new THREE.BoxGeometry(...size);
  const position = geometry.getAttribute('position');
  const knocks = new Map<string, Point>();
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = `${Math.sign(x)},${Math.sign(y)},${Math.sign(z)}`;
    let knock = knocks.get(key);
    if (!knock) {
      const inset = y > 0 ? 0.9 + random() * 0.08 : 1;
      knock = [x * (inset - 1) + (random() - 0.5) * chip, (random() - 0.5) * chip, z * (inset - 1) * 0.4 + (random() - 0.5) * chip];
      knocks.set(key, knock);
    }
    position.setXYZ(i, x + knock[0], y + knock[1], z + knock[2]);
  }
  geometry.computeVertexNormals();
  const light = 0.74 + random() * 0.5;
  const warmth = (random() - 0.5) * 0.22;
  const shade = new THREE.Color(surface.colour).multiply(new THREE.Color().setRGB(light * (1 + warmth), light, light * (1 - warmth)));
  const colour = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) shade.toArray(colour, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  kit.add(geometry, surface, { at, turn });
}

/** Two wheel ruts sweeping through a yard, fading out at both ends. */
function tyreTracks(
  kit: Kit, surface: Surface, rx: number, rz: number, at: Point, random: () => number,
): void {
  const base = new THREE.Color(surface.colour);
  const pressed = base.clone().multiplyScalar(0.48);
  const thrown = base.clone().multiplyScalar(1.28);
  const samples = 24;
  const turn = random() < 0.5 ? -1 : 1;
  // A quadratic sweep in from one side, round the yard and out towards the other.
  const path = (t: number): [number, number] => [
    turn * rx * (-0.62 * (1 - t) ** 2 + 0.05 * 2 * t * (1 - t) + 0.6 * t * t),
    rz * (0.5 * (1 - t) ** 2 - 0.55 * 2 * t * (1 - t) + 0.38 * t * t),
  ];
  for (const wheelSide of [-0.78, 0.78]) {
    const position: number[] = [];
    const colour: number[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const [x, z] = path(t);
      const [nx, nz] = path(Math.min(1, t + 0.01));
      const [px, pz] = path(Math.max(0, t - 0.01));
      const length = Math.hypot(nx - px, nz - pz) || 1;
      const side: [number, number] = [-(nz - pz) / length, (nx - px) / length];
      const strength = Math.sin(Math.PI * t) ** 0.6 * (0.75 + random() * 0.25);
      for (const across of [-0.42, -0.24, 0, 0.24, 0.42]) {
        const reach = wheelSide + across;
        position.push(at[0] + x + side[0] * reach, at[1] + (Math.abs(across) > 0.4 ? 0.055 : 0.08), at[2] + z + side[1] * reach);
        const mark = across === 0 ? pressed : Math.abs(across) < 0.3 ? thrown : base;
        const c = base.clone().lerp(mark, strength);
        colour.push(c.r, c.g, c.b);
      }
    }
    const index: number[] = [];
    for (let i = 0; i < samples; i++) {
      for (let k = 0; k < 4; k++) {
        const a = i * 5 + k;
        index.push(a, a + 1, a + 5, a + 1, a + 6, a + 5);
      }
    }
    const rut = new THREE.BufferGeometry();
    rut.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    rut.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
    rut.setIndex(index);
    rut.computeVertexNormals();
    // Faces must look up whichever way the sweep runs.
    if (rut.getAttribute('normal').getY(1) < 0) {
      for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2]!, index[i + 1]!];
      rut.setIndex(index);
      rut.computeVertexNormals();
    }
    kit.add(rut, surface);
  }
}

/** An irregular patch of ground, e.g. a gravel yard, just above the terrain. */
export function groundPad(kit: Kit, surface: Surface, rx: number, rz: number, at: Point = [0, 0, 0], seed = 3): void {
  const random = randomStream(seed);
  const steps = 56;
  let drift = 1;
  const wobbles = Array.from({ length: steps }, () => {
    drift = drift * 0.7 + 0.3 * (0.86 + random() * 0.24);
    return drift + (random() - 0.5) * 0.07;
  });
  const on = (i: number, reach: number, y: number): Point => {
    const a = (i / steps) * Math.PI * 2;
    const wobble = wobbles[Math.floor(i) % steps]! * reach;
    return [at[0] + Math.cos(a) * rx * wobble, at[1] + y, at[2] - Math.sin(a) * rz * wobble];
  };
  // Colour is graded vertex by vertex, so the yard thins into the soil with no steps.
  const gravel = new THREE.Color(surface.colour);
  const soil = new THREE.Color(0x6a6234);
  const worn: Surface = { ...surface, colour: gravel.clone().lerp(soil, 0.2).getHex() };
  const reaches = [0, 0.22, 0.42, 0.58, 0.72, 0.84, 0.93, 1.02];
  const position: number[] = [];
  const colour: number[] = [];
  const shade = new THREE.Color();
  reaches.forEach((reach, r) => {
    const outer = r / (reaches.length - 1);
    for (let i = 0; i < steps; i++) {
      const ragged = r > 3 ? (random() - 0.5) * 0.09 : 0;
      position.push(...on(i, reach + ragged, 0.07 - 0.058 * outer ** 3));
      const fade = Math.min(1, Math.max(0, smoothstep(0.5, 1, reach) + (r > 2 ? (random() - 0.5) * 0.3 : 0)));
      shade.copy(gravel).lerp(soil, fade * 0.88).multiplyScalar(r === 0 ? 1 : 0.9 + random() * 0.2);
      colour.push(shade.r, shade.g, shade.b);
    }
  });
  const index: number[] = [];
  for (let r = 0; r + 1 < reaches.length; r++) {
    for (let i = 0; i < steps; i++) {
      const j = (i + 1) % steps;
      const [a, b, c, d] = [r * steps + i, (r + 1) * steps + i, (r + 1) * steps + j, r * steps + j];
      index.push(a, b, c);
      if (r > 0) index.push(a, c, d);
    }
  }
  const yard = new THREE.BufferGeometry();
  yard.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  yard.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
  yard.setIndex(index);
  yard.computeVertexNormals();
  kit.add(yard, surface);
  if (rx >= 3 && rz >= 3) tyreTracks(kit, surface, rx, rz, at, random);
  // Loose stones, thickest where wheels have thrown them to the sides.
  kit.fine(() => {
    for (let i = 0; i < 60; i++) {
      const size = 0.04 + random() * random() * 0.14;
      const spot = on(random() * steps, 0.55 + Math.sqrt(random()) * 0.52, 0.05);
      kit.ball(random() < 0.5 ? S.rock : worn, [size, size * 0.6, size * (0.7 + random() * 0.6)], spot,
        [0, random() * 6.28, 0], 0);
    }
  });
}

/** A weathered lump of rock with broken, flat faces. */
export function boulder(kit: Kit, at: Point, radius: number, seed: number): void {
  const geometry = new THREE.IcosahedronGeometry(radius, 1);
  const position = geometry.getAttribute('position');
  const random = randomStream(seed);
  const swell = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i).toFixed(3)},${position.getY(i).toFixed(3)},${position.getZ(i).toFixed(3)}`;
    const k = swell.get(key) ?? 0.68 + random() * 0.62;
    swell.set(key, k);
    position.setXYZ(i, position.getX(i) * k * 1.35, position.getY(i) * k * 0.8, position.getZ(i) * k);
  }
  geometry.computeVertexNormals();
  kit.add(geometry, S.rock, { at, turn: [0, random() * 6.28, 0] });
}

/** A clump of foliage and flowers, for gardens. */
export function planting(kit: Kit, at: Point, size: number, seed: number, flowers = true): void {
  const random = randomStream(seed);
  kit.fine(() => {
    for (let i = 0; i < 4; i++) {
      const r = size * (0.45 + random() * 0.4);
      const p: Point = [at[0] + (random() - 0.5) * size * 1.4, at[1] + r * 0.5, at[2] + (random() - 0.5) * size * 0.8];
      kit.ball(S.leaf, [r, r * 0.75, r], p, [random(), random(), 0]);
      if (!flowers) continue;
      for (let f = 0; f < 5; f++) {
        const a = random() * Math.PI * 2;
        kit.ball(S.bloom, [0.05, 0.05, 0.05], [p[0] + Math.cos(a) * r * 0.8, p[1] + r * 0.5, p[2] + Math.sin(a) * r * 0.8], undefined, 0);
      }
    }
  });
}

export function firewood(kit: Kit, at: Point, yaw = 0, rows = 4): void {
  kit.group({ at, turn: [0, yaw, 0] }, () => {
    kit.fine(() => {
      for (let row = 0; row < rows; row++) {
        for (let i = 0; i < 9 - row; i++) {
          const x = (i - (8 - row) / 2) * 0.23;
          kit.add(new THREE.CylinderGeometry(0.11, 0.11, 0.65, 6), row % 2 ? S.timber : S.timberDark,
            { at: [x, 0.11 + row * 0.2, 0], turn: [Math.PI / 2, 0, 0] });
        }
      }
    });
  });
}

export function chimney(kit: Kit, at: Point, height: number, surface: Surface = S.stone): void {
  kit.box(surface, [0.9, height, 0.75], at);
  kit.box(S.concrete, [1.05, 0.14, 0.9], [at[0], at[1] + height, at[2]]);
  kit.fine(() => kit.post(S.charcoal, 0.14, 0.4, [at[0], at[1] + height + 0.1, at[2]], 8));
}
