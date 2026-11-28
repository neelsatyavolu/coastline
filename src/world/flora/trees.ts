/** Procedurally grown coastal trees, one unit tall, built from bark limbs and leaf cards. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { randomStream } from '../../core/noise';
import { FOLIAGE_CELLS } from './atlas';
import { cardGeometry, v, type Card } from './cards';

export const TREE_KINDS = ['cypress', 'pine', 'redwood', 'oak', 'eucalyptus', 'snag'] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

interface Species {
  /** Atlas cell of the leaf clumps. */
  readonly cell: number;
  /** Width of the impostor frame, in tree heights. */
  readonly frame: number;
  readonly grow: (random: () => number) => Growth;
}

interface Growth {
  readonly wood: THREE.BufferGeometry[];
  readonly cards: Card[];
}

const BARK = { grey: 0, cinnamon: 1, gum: 2, dead: 3 } as const;
/** Radius a leafy limb narrows to, fine enough that its open end never shows. */
const TWIG = 0.0008;

/** A tapered trunk or branch carrying bark coordinates. */
function limb(
  from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number, bark: number, shade = 1,
): THREE.BufferGeometry {
  const axis = to.clone().sub(from);
  const length = axis.length();
  const geometry = new THREE.CylinderGeometry(r1, r0, length, sides, 1, true);
  geometry.translate(0, length / 2, 0);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), axis.normalize()));
  geometry.translate(from.x, from.y, from.z);
  const uv = geometry.getAttribute('uv');
  const leafUv = new Float32Array(uv.count * 2);
  const light = new Float32Array(uv.count);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < uv.count; i++) {
    leafUv.set([uv.getX(i) * 2, uv.getY(i) * length * 6], i * 2);
    // Trunks darken towards the ground, which seats them in it.
    light[i] = shade * (0.45 + 0.55 * Math.min(1, Math.max(0, position.getY(i)) / 0.16));
  }
  geometry.setAttribute('leafUv', new THREE.BufferAttribute(leafUv, 2));
  geometry.setAttribute('cellOffset', new THREE.BufferAttribute(new Float32Array(uv.count).fill(-1 - bark), 1));
  geometry.setAttribute('shade', new THREE.BufferAttribute(light, 1));
  geometry.deleteAttribute('uv');
  return geometry;
}

/**
 * A crooked branch in three segments. Each overlaps the last a little, so the
 * joints stay closed where it bends.
 */
function crooked(
  from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, sides: number, bark: number, shade: number,
  random: () => number, bend = 0.14,
): THREE.BufferGeometry[] {
  const kink = from.distanceTo(to) * bend;
  const joints = [0, 1 / 3, 2 / 3, 1].map((t) => from.clone().lerp(to, t)
    .add(t > 0 && t < 1 ? v((random() - 0.5) * kink, (random() - 0.65) * kink, (random() - 0.5) * kink) : v(0, 0, 0)));
  return [0, 1, 2].map((i) => {
    const start = joints[i]!.clone().lerp(joints[i + 1]!, i === 0 ? 0 : -0.025);
    return limb(start, joints[i + 1]!, r0 + (r1 - r0) * (i / 3), r0 + (r1 - r0) * ((i + 1) / 3), sides, bark, shade);
  });
}

/** A leaf clump as two crossed cards, lit as part of the crown around `core`. */
function clump(
  centre: THREE.Vector3, size: number, random: () => number, core: THREE.Vector3, shade: number, flat = 1,
): Card[] {
  const normal = centre.clone().sub(core).normalize().add(v(0, 0.75, 0)).normalize();
  const spin = random() * Math.PI * 2;
  const droop = (random() - 0.5) * 0.5;
  const plane = (tilt: THREE.Euler, scale: number, light: number): Card => ({
    corners: [v(-1, 0, 1), v(1, 0, 1), v(1, 0, -1), v(-1, 0, -1)]
      .map((p) => p.multiplyScalar(size * 0.5 * scale).applyEuler(tilt).add(centre)),
    normal,
    cellOffset: 0,
    shade: light,
  });
  return [
    plane(new THREE.Euler(0.5 * flat + droop * 0.6, spin, droop * 0.6, 'YXZ'), 1, shade),
    plane(new THREE.Euler(1.35 + droop * 0.5, spin + 1.7, 0, 'YXZ'), 0.8 * flat, shade * 0.86),
  ];
}

const around = (angle: number, radius: number, y: number): THREE.Vector3 =>
  v(Math.cos(angle) * radius, y, Math.sin(angle) * radius);

/** Monterey cypress: a forked trunk leaning inland under broad, layered pads. */
function cypress(random: () => number): Growth {
  const fork = v(-0.04 - random() * 0.1, 0.2 + random() * 0.18, random() * 0.08 - 0.04);
  // The bole narrows into a stub above the fork, closing the join with the limbs.
  const wood = [
    ...crooked(v(0, -0.04, 0), fork, 0.062, 0.034, 8, BARK.grey, 1.05, random),
    limb(fork.clone().setY(fork.y - 0.015), fork.clone().add(v(-0.02, 0.09, 0)), 0.034, TWIG, 8, BARK.grey, 0.9),
  ];
  const cards: Card[] = [];
  const pads = 7 + Math.floor(random() * 2);
  const turn = random() * Math.PI * 2;
  const crown = 0.74 + random() * 0.1;
  for (let a = 0; a < pads; a++) {
    const angle = turn + (a / pads) * Math.PI * 2 + random() * 0.9;
    const reach = a < 2 ? 0.04 + random() * 0.1 : 0.14 + random() * 0.32;
    // Pads on the windward side sit low; those downwind stretch and rise.
    const downwind = -Math.cos(angle);
    const height = a < 2 ? crown + 0.04 + random() * 0.08 : crown - 0.4 + random() * 0.42 + downwind * 0.06;
    const tip = around(angle, reach, height).add(v(-0.15 - Math.max(0, downwind) * 0.1, 0, 0));
    const elbow = fork.clone().lerp(tip, 0.5).add(v((random() - 0.5) * 0.12, -0.06 + random() * 0.1, (random() - 0.5) * 0.12));
    const root = fork.clone().add(v(0, -0.02, 0));
    wood.push(...crooked(root, elbow, 0.022, 0.01, 4, BARK.grey, 0.75, random),
      limb(elbow, tip, 0.01, TWIG, 4, BARK.grey, 0.55));
    const core = tip.clone().setY(tip.y - 0.2);
    for (let i = 0; i < 9; i++) {
      const at = i === 0 ? tip.clone()
        : tip.clone().add(v((random() - 0.5) * 0.3, (random() - 0.5) * 0.24, (random() - 0.5) * 0.3));
      const shade = 0.75 + Math.max(0, (at.y - tip.y) * 4 + 0.35) * 0.7;
      cards.push(...clump(at, 0.23 + random() * 0.13, random, core, shade, 0.85));
    }
    // Foliage down the outer limb, so the pad never floats on a bare fork.
    for (const t of [0, 0.35, 0.7]) {
      cards.push(...clump(elbow.clone().lerp(tip, t), 0.19 + random() * 0.09, random, core, 0.62 + t * 0.2, 0.9));
    }
  }
  return { wood, cards };
}

/** Coast pine: a straight stem with ragged tiers narrowing to a point. */
function pine(random: () => number): Growth {
  const lean = (random() - 0.5) * 0.07;
  const wood = [limb(v(0, -0.04, 0), v(lean, 0.95, 0), 0.036, 0.004, 7, BARK.grey)];
  const cards: Card[] = [];
  const tiers = 11;
  for (let t = 0; t < tiers; t++) {
    const height = 0.22 + (t / tiers) * 0.73 + (random() - 0.5) * 0.04;
    const radius = (1 - t / tiers) * 0.27 + 0.045;
    const count = t > 7 ? 4 : 6;
    for (let a = 0; a < count; a++) {
      const angle = (a / count) * Math.PI * 2 + t * 1.9 + random() * 0.7;
      const stretch = 0.45 + random() * 0.4;
      const at = around(angle, radius * stretch, height + random() * 0.05).add(v(lean * height, 0, 0));
      const shade = 0.52 + stretch * 0.55 + t * 0.018;
      cards.push(...clump(at, radius * (1.15 + random() * 0.4), random, v(lean * height, height - 0.12, 0), shade));
    }
  }
  return { wood, cards };
}

/** Coast redwood: a thick cinnamon column carrying a long, narrow, dense crown. */
function redwood(random: () => number): Growth {
  const wood = [
    limb(v(0, -0.05, 0), v(0, 0.16, 0), 0.05, 0.032, 8, BARK.cinnamon, 0.85),
    limb(v(0, 0.16, 0), v(0, 0.95, 0), 0.032, 0.002, 6, BARK.cinnamon, 0.55),
  ];
  const cards: Card[] = [];
  const tiers = 18;
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers;
    const height = 0.17 + k * 0.8 + (random() - 0.5) * 0.02;
    const radius = (0.09 + 0.13 * Math.sin(Math.min(1, k * 1.2 + 0.22) * Math.PI)) * (1 - k * 0.4) + 0.016;
    for (let a = 0; a < 4; a++) {
      const angle = (a / 4) * Math.PI * 2 + t * 2.4 + random() * 0.8;
      const stretch = 0.25 + random() * 0.65;
      const at = around(angle, radius * stretch, height + (random() - 0.5) * 0.035);
      cards.push(...clump(at, radius * (1.35 + random() * 0.45), random, v(0, height - 0.08, 0), 0.45 + stretch * 0.58));
    }
  }
  cards.push(...clump(v(0, 0.97, 0), 0.08, random, v(0, 0.85, 0), 1.1));
  return { wood, cards };
}

/** Coast live oak: a short gnarled bole under a broad, dense dome. */
function oak(random: () => number): Growth {
  const fork = v((random() - 0.5) * 0.08, 0.2, (random() - 0.5) * 0.08);
  const wood = [
    limb(v(0, -0.05, 0), fork, 0.085, 0.052, 8, BARK.grey, 1.2),
    limb(fork.clone().setY(fork.y - 0.015), fork.clone().add(v(0, 0.11, 0)), 0.052, TWIG, 8, BARK.grey),
  ];
  const cards: Card[] = [];
  const core = v(0, 0.46, 0);
  for (let a = 0; a < 5; a++) {
    const angle = (a / 5) * Math.PI * 2 + random();
    const tip = around(angle, 0.28 + random() * 0.2, 0.46 + random() * 0.22);
    const elbow = fork.clone().lerp(tip, 0.5).add(v((random() - 0.5) * 0.1, 0.06, (random() - 0.5) * 0.1));
    wood.push(...crooked(fork, elbow, 0.032, 0.014, 5, BARK.grey, 0.9, random),
      limb(elbow, tip, 0.014, TWIG, 4, BARK.grey, 0.65));
    // Leaves along the outer limb bury its tip.
    for (const t of [0.25, 0.65, 1]) {
      cards.push(...clump(elbow.clone().lerp(tip, t), 0.15 + random() * 0.08, random, core, 0.55 + t * 0.3, 0.9));
    }
  }
  const count = 53;
  for (let i = 0; i < count; i++) {
    // Spread over the upper dome with the golden angle, a few tucked inside.
    const k = (i + 0.5) / count;
    // The skirt hangs below the fork, hiding most of the limbs.
    const lift = 1 - k * 1.55;
    const ring = Math.sqrt(Math.max(0, 1 - lift * lift));
    const depth = i % 5 === 0 ? 0.55 : 0.82 + random() * 0.22;
    const angle = i * 2.39996;
    const at = v(Math.cos(angle) * ring * 0.58 * depth, 0.52 + lift * (lift > 0 ? 0.4 : 0.5) * depth, Math.sin(angle) * ring * 0.58 * depth);
    const shade = 0.42 + depth * 0.45 + Math.max(0, lift) * 0.38;
    cards.push(...clump(at, 0.25 + random() * 0.11, random, core, shade, 0.9));
  }
  return { wood, cards };
}

/** A hanging spray: two vertical cards at right angles. */
function hanging(centre: THREE.Vector3, size: number, random: () => number, shade: number): Card[] {
  const spin = random() * Math.PI;
  return [0, Math.PI / 2].map((turn): Card => {
    const across = around(spin + turn, size * 0.38, 0);
    const half = v(0, size * 0.55, 0);
    return {
      corners: [
        centre.clone().sub(across).sub(half), centre.clone().add(across).sub(half),
        centre.clone().add(across).add(half), centre.clone().sub(across).add(half),
      ],
      normal: centre.clone().setY(0.35).normalize().add(v(0, 0.7, 0)).normalize(),
      cellOffset: 0,
      shade,
    };
  });
}

/** Blue gum: a tall pale trunk, steep limbs and open crowns of hanging leaves. */
function eucalyptus(random: () => number): Growth {
  const lean = (random() - 0.5) * 0.22;
  const base = 0.32 + random() * 0.24;
  const middle = v(lean * 0.2 + (random() - 0.5) * 0.06, base, (random() - 0.5) * 0.07);
  const top = v(lean, 0.86 + random() * 0.08, (random() - 0.5) * 0.08);
  const wood = [
    ...crooked(v(0, -0.04, 0), middle, 0.028, 0.018, 7, BARK.gum, 1, random, 0.05),
    limb(middle, top, 0.018, TWIG, 6, BARK.gum),
  ];
  const cards: Card[] = [];
  const spray = (centre: THREE.Vector3, spread: number, size: number, shade: number): void => {
    const at = centre.clone().add(v((random() - 0.5) * spread, (random() - 0.55) * spread * 0.7, (random() - 0.5) * spread));
    cards.push(...hanging(at, size + random() * 0.08, random, shade));
  };
  const limbs = 6 + Math.floor(random() * 2);
  for (let a = 0; a < limbs; a++) {
    const start = middle.clone().lerp(top, 0.08 + (a / limbs) * 0.78);
    const angle = a * 2.4 + random();
    const tip = start.clone().add(around(angle, 0.07 + random() * 0.15, 0.07 + random() * 0.11));
    wood.push(limb(start, tip, 0.009, TWIG, 4, BARK.gum, 0.8));
    // One spray swallows the tip; the rest gather round it and back along the limb.
    spray(tip, 0, 0.17, 0.95);
    for (let i = 0; i < 4; i++) spray(tip, 0.16, 0.14, 0.65 + random() * 0.5);
    for (const t of [0.5, 0.78]) spray(start.clone().lerp(tip, t), 0.05, 0.13, 0.7);
  }
  spray(top, 0, 0.16, 1.1);
  for (let i = 0; i < 5; i++) spray(top.clone().setY(top.y - 0.04), 0.14, 0.14, 1.05);
  return { wood, cards };
}

/** A dead standing trunk with broken limbs and bare twigs. */
function snag(random: () => number): Growth {
  const top = v((random() - 0.5) * 0.12, 0.86, (random() - 0.5) * 0.08);
  const wood = [limb(v(0, -0.04, 0), top, 0.048, 0.012, 7, BARK.dead)];
  const cards: Card[] = [];
  for (let a = 0; a < 6; a++) {
    const start = v(0, 0, 0).lerp(top, 0.38 + a * 0.1);
    const angle = a * 2.4 + random();
    const tip = start.clone().add(around(angle, 0.1 + random() * 0.2, 0.03 + random() * 0.16));
    wood.push(limb(start, tip, 0.016, 0.003, 4, BARK.dead));
    cards.push(...hanging(tip.clone().add(v(0, 0.06, 0)), 0.16 + random() * 0.12, random, 1));
  }
  return { wood, cards };
}

export const SPECIES: Record<TreeKind, Species> = {
  cypress: { cell: FOLIAGE_CELLS.cypressClump, frame: 1.45, grow: cypress },
  pine: { cell: FOLIAGE_CELLS.pineClump, frame: 0.8, grow: pine },
  redwood: { cell: FOLIAGE_CELLS.firSpray, frame: 0.62, grow: redwood },
  oak: { cell: FOLIAGE_CELLS.oakClump, frame: 1.6, grow: oak },
  eucalyptus: { cell: FOLIAGE_CELLS.eucaClump, frame: 0.85, grow: eucalyptus },
  snag: { cell: FOLIAGE_CELLS.deadTwig, frame: 0.8, grow: snag },
};

export function treeGeometry(kind: TreeKind, seed: number): THREE.BufferGeometry {
  const { wood, cards } = SPECIES[kind].grow(randomStream(seed));
  const merged = mergeGeometries([...wood, cardGeometry(cards)]);
  if (!merged) throw new Error(`Tree geometry attributes did not line up for ${kind}`);
  return merged;
}
