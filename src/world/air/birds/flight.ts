/** Where every bird is: pure functions of time and distance down the road. */
import { clamp, smoothstep, TAU } from '../../../core/math';
import { hash, randomStream } from '../../../core/noise';
import { roadSlopeX, roadY } from '../../road';
import { coastShape, SHOULDER } from '../../terrain';

export interface Pose {
  s: number;
  u: number;
  /** Height in world units. */
  y: number;
  yaw: number;
  bank: number;
  pitch: number;
  /** Wing beat: radians through the stroke, and strength from 0 to 1. */
  phase: number;
  beat: number;
}

export const emptyPose = (): Pose => ({ s: 0, u: 0, y: 0, yaw: 0, bank: 0, pitch: 0, phase: 0, beat: 0 });

/** Yaw that points a bird's -Z head along a velocity in road coordinates. */
export function headingYaw(s: number, ds: number, du: number): number {
  const slope = roadSlopeX(s);
  const vx = du * Math.hypot(1, slope) + slope * ds;
  return Math.atan2(-vx, ds);
}

export const GULL_CELL = 340;

export interface Gull {
  readonly ds: number;
  readonly du: number;
  readonly dy: number;
  readonly radiusS: number;
  readonly radiusU: number;
  /** Radians per second round the loop; the sign sets the direction. */
  readonly rate: number;
  readonly seed: number;
}

export interface GullFlock {
  readonly s: number;
  readonly u: number;
  readonly y: number;
  readonly birds: readonly Gull[];
}

/** The gulls working one stretch of coast, or none. */
export function gullFlock(cell: number): GullFlock | null {
  const random = randomStream(cell * 7919 + 271);
  if (random() < 0.12) return null;
  const s = (cell + 0.15 + random() * 0.7) * GULL_CELL;
  // Most circle the cliff edge; some come right over the road.
  const overRoad = random() < 0.34;
  const u = overRoad ? 2 + random() * 10 : SHOULDER + Math.min(coastShape(s).bluff, 55) + random() * 14;
  // Any flock whose loops can reach the road flies well clear of the cars.
  const y = roadY(s) + (u < 45 ? 11 : 4) + random() * 9;
  const count = 5 + Math.floor(random() * 8);
  const turn = random() < 0.5 ? -1 : 1;
  const birds = Array.from({ length: count }, (): Gull => {
    const radius = 6 + random() * (overRoad ? 14 : 22);
    const radiusU = radius * (0.45 + random() * 0.4);
    return {
      ds: (random() - 0.5) * 55,
      // No loop may reach far enough inland to meet the rock cuts.
      du: Math.max((random() - 0.5) * 18, radiusU - 5 - u),
      dy: (random() - 0.35) * 9,
      radiusS: radius * (0.9 + random() * 0.8),
      radiusU,
      rate: turn * (random() < 0.85 ? 1 : -1) * (5.5 + random() * 3.5) / radius,
      seed: random() * 100,
    };
  });
  return { s, u, y, birds };
}

export function gullPose(flock: GullFlock, bird: Gull, time: number, out: Pose): Pose {
  const a = bird.seed + time * bird.rate;
  const sin = Math.sin(a);
  const cos = Math.cos(a);
  out.s = flock.s + bird.ds + cos * bird.radiusS;
  out.u = flock.u + bird.du + sin * bird.radiusU;
  const swell = Math.sin(time * 0.37 + bird.seed) * 1.5 + Math.sin(time * 0.17 + bird.seed * 3.1) * 1.8;
  // Heights follow the road's rise and fall under the loop.
  out.y = flock.y + roadY(out.s) - roadY(flock.s) + bird.dy + swell;
  out.yaw = headingYaw(out.s, -sin * bird.radiusS * bird.rate, cos * bird.radiusU * bird.rate);
  out.bank = -Math.sign(bird.rate) * (0.26 + 0.12 * Math.sin(time * 0.8 + bird.seed));
  out.pitch = Math.cos(time * 0.37 + bird.seed) * 0.09;
  // Short bouts of wing beats between long glides.
  const bout = Math.sin(time * 0.53 + bird.seed * 7) + Math.sin(time * 0.29 + bird.seed * 13);
  out.beat = smoothstep(0.25, 0.95, bout);
  out.phase = time * (2.7 + (bird.seed % 1) * 0.5) * TAU + bird.seed;
  return out;
}

export const PELICAN_SPACING = 620;
const PELICAN_SPEED = 11.5;
export const PELICANS_PER_LINE = 9;

export interface PelicanFamily {
  /** +1 flies up the road, -1 towards the oncoming car. */
  readonly direction: 1 | -1;
  /** Ridge soarers ride the updraught at the cliff; the others skim the swell. */
  readonly ridge: boolean;
}

export const PELICAN_FAMILIES: readonly PelicanFamily[] = [
  { direction: 1, ridge: false },
  { direction: -1, ridge: true },
];

/** The line of a family that is closest to `near` at `time`. */
export function pelicanLine(family: PelicanFamily, near: number, time: number): number {
  return Math.round((near - family.direction * PELICAN_SPEED * time) / PELICAN_SPACING);
}

const SHORE_STEP = 35;
const shore = new Map<number, number>();

function shoreNode(i: number): number {
  let value = shore.get(i);
  if (value === undefined) {
    value = 0;
    for (let k = -2; k <= 2; k++) {
      const shape = coastShape((i + k) * SHORE_STEP);
      value = Math.max(value, shape.bluff + shape.cliff);
    }
    if (shore.size > 800) shore.clear();
    shore.set(i, value);
  }
  return value;
}

/** A smooth offset that is always beyond the foot of the cliffs. */
export function offshore(s: number): number {
  const at = s / SHORE_STEP;
  const i = Math.floor(at);
  return SHOULDER + shoreNode(i) + (shoreNode(i + 1) - shoreNode(i)) * (at - i);
}

export function pelicanPose(
  family: PelicanFamily, line: number, place: number, time: number, out: Pose,
): Pose {
  const jitter = hash(line * 31 + place, 903);
  const lead = line * PELICAN_SPACING + hash(line, 901) * 80 + family.direction * PELICAN_SPEED * time;
  out.s = lead - family.direction * (place * 3.3 + jitter * 1.1);
  const wave = Math.sin(time * 0.75 - place * 0.55 + line);
  if (family.ridge) {
    out.u = offshore(out.s) + 4 + place * 0.9 + Math.sin(time * 0.21 + line) * 3;
    out.y = roadY(out.s) - 3.5 + wave * 0.9 + Math.sin(time * 0.13 + line * 2) * 3 + place * 0.16;
  } else {
    out.u = offshore(out.s) + 16 + place * 1.5 + Math.sin(time * 0.17 + line) * 5;
    out.y = 2.1 + wave * 0.55 + jitter * 0.35;
  }
  out.yaw = headingYaw(out.s, family.direction * PELICAN_SPEED, 0);
  out.bank = wave * 0.05;
  out.pitch = Math.cos(time * 0.75 - place * 0.55 + line) * 0.05;
  // A few strokes pass down the line, each bird taking its cue from the one ahead.
  out.beat = smoothstep(0.45, 0.88, Math.sin(time * 0.72 - place * 0.4 + line * 2.3));
  out.phase = time * 1.75 * TAU - place * 0.9;
  return out;
}

export const SKEIN_SPACING = 1300;
export const BIRDS_PER_SKEIN = 11;
const SKEIN_SPEED = 8;

export const skeinIndex = (near: number, time: number): number =>
  Math.round((near + SKEIN_SPEED * time) / SKEIN_SPACING);

/** A loose V of birds far out over the water. */
export function skeinPose(skein: number, place: number, time: number, out: Pose): Pose {
  const rank = Math.ceil(place / 2);
  const wing = place % 2 ? 1 : -1;
  const jitter = hash(skein * 53 + place, 911);
  out.s = skein * SKEIN_SPACING - SKEIN_SPEED * time + rank * (5 + jitter * 2.5);
  out.u = 260 + hash(skein, 912) * 190 + wing * rank * (3.6 + jitter) + Math.sin(time * 0.1 + skein) * 14;
  out.y = 46 + hash(skein, 913) * 42 + Math.sin(time * 0.6 - rank * 0.5) * 0.8 + jitter;
  out.yaw = headingYaw(out.s, -SKEIN_SPEED, 0);
  out.bank = 0;
  out.pitch = 0;
  out.beat = clamp(0.35 + Math.sin(time * 0.5 + jitter * 9) * 0.7, 0, 1);
  out.phase = time * 2.9 * TAU + jitter * 20;
  return out;
}
