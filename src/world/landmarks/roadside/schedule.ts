/**
 * What stands beside the road and where: pure functions of distance, shared by
 * the chunk worker and the drawing code.
 */
import { hash } from '../../../core/noise';
import { advisorySpeed, bendsBetween, type Bend } from '../../bends';
import { roadCurvature } from '../../road';
import { sitesBetween, siteInCell, type Site } from '../../sites';
import { bridgeInCell, cutHeight, onBridge } from '../../terrain';
import { townWeight } from '../../towns';
import { tunnelCover } from '../../tunnels';
import { drivewayFor, trackDistance } from '../placement';

const WALL_CELL = 430;
const POLE_SPACING = 40;
export const POLE_U = -11.2;

const nearVista = (s: number): boolean => {
  const cell = Math.floor(s / 620);
  return [cell - 1, cell, cell + 1].some((c) => {
    const site = siteInCell(c);
    return site.kind === 'vista' && Math.abs(s - site.s) < 56;
  });
};

/** Stretches where a mortared stone parapet replaces the seaward steel rail. */
export function stoneWallAt(s: number): boolean {
  if (s < 0 || onBridge(s) || tunnelCover(s) > 0 || townWeight(s) > 0) return false;
  if (nearVista(s)) return true;
  const cell = Math.floor(s / WALL_CELL);
  if (hash(cell, 931) > 0.4) return false;
  const from = cell * WALL_CELL + 30 + hash(cell, 932) * 160;
  return s >= from && s < from + 70 + hash(cell, 933) * 150;
}

/** Parapets are laid in segments this long, aligned to multiples of it. */
export const WALL_LENGTH = 3;
/** How far a run's squared end pier stands proud of its last segment. */
export const WALL_PIER_REACH = 0.39;

/** True where a laid wall segment stands. */
export const wallCovers = (s: number): boolean =>
  stoneWallAt((Math.floor(s / WALL_LENGTH) + 0.5) * WALL_LENGTH);

/** True where the steel rail runs: it butts against the parapet's end piers. */
export const railedAt = (s: number): boolean => !onBridge(s) && tunnelCover(s) === 0 && townWeight(s) === 0 && !wallCovers(s)
  && !wallCovers(s - WALL_PIER_REACH) && !wallCovers(s + WALL_PIER_REACH);

const standable = (s: number): boolean => !onBridge(s) && cutHeight(s) < 1 && townWeight(s) === 0;

const inDriveway = (s: number): boolean => sitesBetween(s - 60, s + 60).some((site) => {
  const track = drivewayFor(site);
  return track !== null && trackDistance(track, s, POLE_U) < 2.8;
});

/**
 * Where pole number `n` stands: on its multiple of the spacing, stepped a few
 * metres aside if a driveway crosses there, or nowhere if the ground forbids.
 */
function poleSlot(n: number): number | null {
  const base = n * POLE_SPACING + 7;
  if (!standable(base)) return null;
  return [0, 5.5, -5.5].map((d) => base + d).find((s) => standable(s) && !inDriveway(s)) ?? null;
}

/** The pole that the wires from the one at `s` run on to. */
export const nextPole = (s: number): number | null => poleSlot(Math.round((s - 7) / POLE_SPACING) + 1);

/** Pole positions along `[from, to)`. */
export function polesBetween(from: number, to: number): number[] {
  const out: number[] = [];
  for (let n = Math.floor((from - 14) / POLE_SPACING); n * POLE_SPACING < to + 14; n++) {
    const s = poleSlot(n);
    if (s !== null && s >= from && s < to) out.push(s);
  }
  return out;
}

export type Warning = 'curveLeft' | 'curveRight' | 'reverseLeft' | 'reverseRight' | 'windingLeft' | 'windingRight' | 'deer' | 'rocks';
export type PlaceName = 'vistaAhead' | 'vista' | 'lighthouse' | 'ranch' | 'chapel' | 'camp';

/** How many names a place of this kind rotates through. */
export const PLACE_VARIANTS: Readonly<Record<PlaceName, number>> = {
  vistaAhead: 1, vista: 4, lighthouse: 3, ranch: 3, chapel: 3, camp: 3,
};

/** Sites of a kind come round every eight cells or so, so this steps the name each time. */
export const placeVariant = (site: Site, place: PlaceName): number => {
  // Overlooks come round twice as often.
  const turn = Math.floor(site.id / (place === 'vista' ? 4 : 8));
  const count = PLACE_VARIANTS[place];
  return ((turn % count) + count) % count;
};

export type Face =
  | { readonly kind: 'limit'; readonly mph: number }
  | { readonly kind: 'warning'; readonly warning: Warning }
  | { readonly kind: 'advisory'; readonly mph: number }
  /** The plate under a warning saying how far off it is. */
  | { readonly kind: 'distance'; readonly feet: number }
  | { readonly kind: 'chevron'; readonly right: boolean }
  | { readonly kind: 'mile'; readonly miles: number }
  | { readonly kind: 'place'; readonly place: PlaceName; readonly variant: number }
  | { readonly kind: 'bridge'; readonly name: number };

export interface Sign {
  readonly s: number;
  readonly u: number;
  /** True when it faces traffic travelling towards greater `s`. */
  readonly forward: boolean;
  readonly face: Face;
  /** Warns of a sharp bend: no other sign crowds it out. */
  readonly urgent?: true;
}

export const BRIDGE_NAMES = ['Alder', 'Tanbark', 'Heron', 'Soberanes Spring', 'Foghorn', 'Madrone', 'Otter Cove', 'Quail Hollow'] as const;

/** Verge offsets that clear both barriers. */
const SEAWARD = 7.75;
const INLAND = -8.75;

/** The tightest bend on this road is about 130 m in radius. */
const SHARP = 1 / 240;
const CHEVRON = 1 / 175;
/** Chevrons round bends tighter than this always stand. */
const TIGHT_CHEVRON = 1 / 95;
/** Extra setback of a chevron behind a stone parapet. */
const BEHIND_WALL = 0.45;
const CURVE_LEAD = 75;
const SCAN = 8;

const bend = (s: number): number => {
  const k = roadCurvature(s);
  return Math.abs(k) > SHARP ? Math.sign(k) : 0;
};

/** True where a sharp bend begins, after a settled stretch the other way or straight. */
export function curveStartsAt(s: number): boolean {
  const here = bend(s);
  if (here === 0) return false;
  for (let back = SCAN; back <= SCAN * 6; back += SCAN) if (bend(s - back) === here) return false;
  return true;
}

export { advisorySpeed };

function curveSigns(from: number, to: number, out: Sign[]): void {
  const first = Math.ceil((from + CURVE_LEAD) / SCAN) * SCAN;
  for (let start = first; start < to + CURVE_LEAD; start += SCAN) {
    if (!curveStartsAt(start)) continue;
    const s = start - CURVE_LEAD;
    if (s < 60 || onBridge(s) || nearSharpBend(start) || nearSharpBend(s)) continue;
    const right = bend(start) > 0;
    let reverse = false;
    for (let d = 40; d <= 130; d += SCAN) reverse ||= bend(start + d) === -bend(start);
    const warning: Warning = reverse ? (right ? 'reverseRight' : 'reverseLeft') : right ? 'curveRight' : 'curveLeft';
    out.push({ s, u: SEAWARD, forward: true, face: { kind: 'warning', warning } });
    out.push({ s, u: SEAWARD, forward: true, face: { kind: 'advisory', mph: advisorySpeed(start) } });
  }
}

/** The sharp bend sections near `s`; their own signs replace the usual curve warnings. */
const sharpBendsNear = (s: number): readonly Bend[] => bendsBetween(s - 400, s + BEND_SIGN_LEAD + 30);
const nearSharpBend = (s: number): boolean =>
  sharpBendsNear(s).some((bend) => s > bend.start - BEND_SIGN_LEAD - 20 && s < bend.end + 20);
/** Between the signs either way round a section, where a speed limit would contradict them. */
const inSharpBendZone = (s: number): boolean => bendsBetween(s - 800, s + 400).some((bend) =>
  s > bend.start - BEND_SIGN_LEAD - 20 && s < bend.end + BEND_SIGN_LEAD + 20);

/** Where the "sharp bends" sign and its distance plate stand before a section. */
export const BEND_SIGN_LEAD = 250;
/** 250 m, as the plate says it. */
const BEND_SIGN_FEET = 800;

/** "Sharp bends 800 ft" well ahead, then the reverse-curve warning and advisory speed. */
function bendSigns(from: number, to: number, out: Sign[]): void {
  for (const bend of bendsBetween(from - 10, to + BEND_SIGN_LEAD + 10)) {
    const ahead = bend.start - BEND_SIGN_LEAD;
    const winding: Warning = bend.entry > 0 ? 'windingRight' : 'windingLeft';
    out.push({ s: ahead, u: SEAWARD, forward: true, face: { kind: 'warning', warning: winding }, urgent: true });
    out.push({ s: ahead, u: SEAWARD, forward: true, face: { kind: 'distance', feet: BEND_SIGN_FEET }, urgent: true });
    const near = bend.start - CURVE_LEAD;
    const warning: Warning = bend.entry > 0 ? 'reverseRight' : 'reverseLeft';
    out.push({ s: near, u: SEAWARD, forward: true, face: { kind: 'warning', warning }, urgent: true });
    out.push({ s: near, u: SEAWARD, forward: true, face: { kind: 'advisory', mph: bend.mph }, urgent: true });
  }
}

/**
 * Chevrons march round the outside of the tightest bends. Round the very
 * tightest nothing crowds them out, and behind a parapet they stand a little
 * further back.
 */
function chevrons(from: number, to: number, out: Sign[]): void {
  for (let s = Math.ceil(from / 18) * 18; s < to; s += 18) {
    const k = roadCurvature(s);
    if (Math.abs(k) < CHEVRON || onBridge(s) || s < 60) continue;
    const right = k > 0;
    const u = right ? INLAND : stoneWallAt(s) ? SEAWARD + BEHIND_WALL : SEAWARD;
    const sign: Sign = { s, u, forward: true, face: { kind: 'chevron', right } };
    out.push(Math.abs(k) > TIGHT_CHEVRON ? { ...sign, urgent: true } : sign);
  }
}

/** Calls `visit` for each multiple of `spacing` (plus `phase`) in `[from, to)`. */
function every(from: number, to: number, spacing: number, phase: number, visit: (s: number, n: number) => void): void {
  for (let n = Math.ceil((from - phase) / spacing); n * spacing + phase < to; n++) {
    const s = n * spacing + phase;
    if (s >= 0 && !onBridge(s)) visit(s, n);
  }
}

function siteSigns(from: number, to: number, out: Sign[]): void {
  const add = (site: Site, lead: number, place: PlaceName): void => {
    const s = site.s - lead;
    if (s >= from && s < to && !onBridge(s)) {
      out.push({ s, u: SEAWARD + 0.55, forward: true, face: { kind: 'place', place, variant: placeVariant(site, place) } });
    }
  };
  for (const site of sitesBetween(from - 20, to + 280)) {
    if (site.kind === 'vista') {
      add(site, 230, 'vistaAhead');
      add(site, 48, 'vista');
      // The tower is seen from far off; its sign stands well short of the view.
    } else if (site.kind !== 'house') add(site, site.kind === 'lighthouse' ? 150 : 52, site.kind);
  }
}

function bridgeSigns(from: number, to: number, out: Sign[]): void {
  for (let cell = Math.floor(from / 2100) - 1; cell <= Math.floor(to / 2100) + 1; cell++) {
    const bridge = bridgeInCell(cell);
    const s = bridge.centre - bridge.halfSpan - 26;
    if (cell < 0 || s < from || s >= to) continue;
    const name = Math.floor(hash(cell, 941) * BRIDGE_NAMES.length);
    out.push({ s, u: SEAWARD + 0.5, forward: true, face: { kind: 'bridge', name } });
  }
}

/** Signs closer than this on one side of the road would hide each other. */
const ELBOW_ROOM = 18;

/** Which sign wins the spot; a curve warning and its speed plate share one post. */
function rank({ face, urgent }: Sign): number {
  if (urgent) return 6;
  if (face.kind === 'place' || face.kind === 'bridge') return 5;
  if (face.kind === 'advisory' || face.kind === 'distance') return 4;
  if (face.kind === 'warning') return face.warning === 'deer' || face.warning === 'rocks' ? 2 : 4;
  if (face.kind === 'limit') return 3;
  return face.kind === 'mile' ? 1 : 0;
}

function everySign(from: number, to: number): Sign[] {
  const out: Sign[] = [];
  curveSigns(from, to, out);
  bendSigns(from, to, out);
  chevrons(from, to, out);
  siteSigns(from, to, out);
  bridgeSigns(from, to, out);
  const limit = (n: number): number => 35 + 5 * Math.floor(hash(n, 942) * 5);
  every(from, to, 930, 140, (s, n) => {
    if (!inSharpBendZone(s)) out.push({ s, u: SEAWARD, forward: true, face: { kind: 'limit', mph: limit(n) } });
  });
  every(from, to, 930, 350, (s, n) => {
    if (!inSharpBendZone(s)) out.push({ s, u: INLAND, forward: false, face: { kind: 'limit', mph: limit(n) } });
  });
  // A marker every tenth of a mile would be clutter; every quarter reads well.
  every(from, to, 402.336, 96, (s, n) => {
    out.push({ s, u: SEAWARD - 0.2, forward: true, face: { kind: 'mile', miles: 12 + (n * 25) / 100 } });
  });
  every(from, to, 1340, 610, (s, n) => {
    if (hash(n, 943) < 0.6) out.push({ s, u: SEAWARD, forward: true, face: { kind: 'warning', warning: 'deer' } });
  });
  every(from, to, 380, 55, (s) => {
    if (cutHeight(s + 60) > 7 && cutHeight(s - 320) < 7) {
      out.push({ s, u: SEAWARD, forward: true, face: { kind: 'warning', warning: 'rocks' } });
    }
  });
  return out.filter((sign) => sign.s >= from && sign.s < to && !onBridge(sign.s) && tunnelCover(sign.s) === 0);
}

export function signsBetween(from: number, to: number): Sign[] {
  // Neighbouring chunks are consulted, so the answer doesn't depend on the cut.
  const nearby = everySign(from - ELBOW_ROOM, to + ELBOW_ROOM);
  const beats = (a: Sign, b: Sign): boolean => rank(a) > rank(b) || (rank(a) === 5 && rank(b) === 5 && a.s < b.s);
  return nearby.filter((sign) => sign.s >= from && sign.s < to && !nearby.some((other) =>
    beats(other, sign) && Math.abs(other.s - sign.s) < ELBOW_ROOM && Math.sign(other.u) === Math.sign(sign.u)));
}
