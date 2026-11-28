/**
 * The tunnel's concrete lining, lamps, fans and the two portals, built with
 * the landmark kit in chunk-local space.
 */
import type * as THREE from 'three';
import { CHUNK_LENGTH, type Lod } from '../chunkTypes';
import { createKit, type Kit } from '../landmarks/kit';
import { Layer, S, type Surface } from '../landmarks/surfaces';
import { roadHeading } from '../road';
import { terrainHeight } from '../terrain';
import type { Tunnel } from '../tunnels';
import { CROWN, FRAME_REACH, FRAME_TOP, SPRING, WALL_LAND, WALL_SEA, floorAt, liningPoint, vault, type Point } from './shape';

const finish = (colour: number, layer: number, tile: number, roughness: number, glow = 0): Surface =>
  ({ colour, layer, tile, roughness, metalness: 0, glow });

/** Washable panels low down, sooty shotcrete above, a lit band of lamps along the vault. */
const PANEL = finish(0xc9c6bc, Layer.plaster, 1.2, 0.4);
const SHOTCRETE = finish(0x6a665f, Layer.plaster, 3.2, 0.95);
const KERB = finish(0x8d877b, Layer.plaster, 2, 0.9);
const LAMP = finish(0xfff0d2, Layer.plain, 1, 0.3, 3.2);
const HOUSING = finish(0x3a3b3d, Layer.plain, 1, 0.5);
const PORTAL = finish(0xa49c8c, Layer.plaster, 2.6, 0.9);
const COPING = finish(0x8c8476, Layer.plaster, 2, 0.88);

/** Height of the washable panels and of the walkways. */
const PANEL_TOP = 1.7;
const KERB_TOP = 0.28;
const KERB_SEA = 6.85;
const KERB_LAND = -8.6;
/** How far the walkway faces reach below the road, so no gap shows under them. */
const KERB_FOOT = -0.4;
const VAULT_STEPS = 12;
const RING_STEP: Record<Lod, number> = { 0: 3, 1: 12 };
const LAMP_STEP = 6;
const FAN_STEP = 96;

/** The inner surface as a chain of `[u, lift, surface]` from the seaward kerb round to the inland one. */
function profile(): ReadonlyArray<readonly [number, number, Surface]> {
  const chain: Array<readonly [number, number, Surface]> = [
    [KERB_SEA, KERB_FOOT, KERB], [KERB_SEA, KERB_TOP, KERB], [WALL_SEA, KERB_TOP, PANEL],
    [WALL_SEA, PANEL_TOP, SHOTCRETE], [WALL_SEA, SPRING, SHOTCRETE],
  ];
  for (let i = 1; i < VAULT_STEPS; i++) {
    const [u, lift] = vault((Math.PI * i) / VAULT_STEPS);
    chain.push([u, lift, SHOTCRETE]);
  }
  chain.push([WALL_LAND, SPRING, SHOTCRETE], [WALL_LAND, PANEL_TOP, PANEL], [WALL_LAND, KERB_TOP, KERB],
    [KERB_LAND, KERB_TOP, KERB], [KERB_LAND, KERB_FOOT, KERB]);
  return chain;
}

const PROFILE = profile();

function bore(kit: Kit, s0: number, a: number, b: number, lod: Lod): void {
  const rings: number[] = [];
  const step = RING_STEP[lod];
  for (let s = a; s < b; s += step) rings.push(s);
  rings.push(b);
  for (let r = 0; r + 1 < rings.length; r++) {
    const [p, q] = [rings[r]!, rings[r + 1]!];
    for (let i = 0; i + 1 < PROFILE.length; i++) {
      const [u0, y0, surface] = PROFILE[i]!;
      const [u1, y1] = PROFILE[i + 1]!;
      kit.face(surface, [
        liningPoint(s0, p, u0, y0), liningPoint(s0, q, u0, y0), liningPoint(s0, q, u1, y1), liningPoint(s0, p, u1, y1),
      ], true);
    }
  }
}

/** Lamp strips either side of the crown, and pairs of jet fans now and then. */
function fittings(kit: Kit, s0: number, a: number, b: number, tunnel: Tunnel): void {
  for (let s = Math.ceil((tunnel.start + 3) / LAMP_STEP) * LAMP_STEP; s < tunnel.end - 2; s += LAMP_STEP) {
    if (s < a || s >= b) continue;
    const turn: Point = [0, -roadHeading(s), 0];
    for (const angle of [0.36, 0.64]) {
      const [u, lift] = vault(Math.PI * angle);
      const at = liningPoint(s0, s, u, lift - 0.12);
      kit.block(HOUSING, [0.34, 0.12, 2.2], at, turn);
      kit.block(LAMP, [0.24, 0.04, 2.0], [at[0], at[1] - 0.07, at[2]], turn);
    }
  }
  for (let s = tunnel.start + 40; s < tunnel.end - 40; s += FAN_STEP) {
    if (s < a || s >= b) continue;
    for (const u of [-3.4, 1.9]) {
      const from = liningPoint(s0, s - 1.6, u, CROWN - 1.25);
      const to = liningPoint(s0, s + 1.6, u, CROWN - 1.25);
      kit.bar(S.galvanised, from, to, 0.52, 12);
      kit.bar(HOUSING, from, liningPoint(s0, s - 1.4, u, CROWN - 1.25), 0.5, 12);
      kit.bar(S.galvanised, liningPoint(s0, s, u, CROWN - 0.75), liningPoint(s0, s, u, CROWN - 0.1), 0.05, 4);
    }
  }
}

/**
 * A portal: a concrete frame round the opening, set into the cut. The roof's
 * ground comes down onto its top and the cut rises either side of it.
 */
function portal(kit: Kit, s0: number, s: number, facing: 1 | -1): void {
  const front = (u: number, lift: number): Point => liningPoint(s0, s, u, lift);
  const turn: Point = [0, -roadHeading(s), 0];
  const depth = 1.4;
  // Piers either side, standing back from the face into the hill.
  for (const u of [WALL_LAND - FRAME_REACH / 2, WALL_SEA + FRAME_REACH / 2]) {
    const foot = Math.min(floorAt(s, u), terrainHeight(s, u)) - floorAt(s, u) - 0.5;
    const p = front(u, foot);
    kit.box(PORTAL, [FRAME_REACH, FRAME_TOP - foot, depth], [p[0], p[1], p[2] - facing * (depth / 2 - 0.05)], turn);
  }
  // The headwall: from the vault's edge up to the top of the frame.
  const edge: Array<readonly [number, number]> = [[WALL_SEA, SPRING]];
  for (let i = 1; i < VAULT_STEPS; i++) edge.push(vault((Math.PI * i) / VAULT_STEPS));
  edge.push([WALL_LAND, SPRING]);
  for (let i = 0; i + 1 < edge.length; i++) {
    const [u0, l0] = edge[i]!;
    const [u1, l1] = edge[i + 1]!;
    kit.face(PORTAL, [front(u0, l0), front(u1, l1), front(u1, FRAME_TOP), front(u0, FRAME_TOP)], true);
  }
  // A coping along the top, standing a little proud towards the approaching road.
  const width = WALL_SEA - WALL_LAND + FRAME_REACH * 2 + 0.4;
  const centre = front((WALL_SEA + WALL_LAND) / 2, FRAME_TOP - 0.35);
  kit.box(COPING, [width, 0.55, depth + 0.3], [centre[0], centre[1], centre[2] - facing * (depth / 2 - 0.2)], turn);
}

/** The bore of `tunnel` within the chunk starting at `s0`, or null if none of it is there. */
export function boreGeometry(tunnel: Tunnel, s0: number, lod: Lod): THREE.BufferGeometry | null {
  const a = Math.max(tunnel.start, s0);
  const b = Math.min(tunnel.end, s0 + CHUNK_LENGTH);
  if (a >= b) return null;
  const kit = createKit();
  bore(kit, s0, a, b, lod);
  if (lod === 0) kit.fine(() => fittings(kit, s0, a, b, tunnel));
  return kit.build(lod === 1);
}

/** The portal standing at `s`, built in the chunk that holds it. */
export function portalGeometry(s0: number, s: number, facing: 1 | -1): THREE.BufferGeometry {
  const kit = createKit();
  portal(kit, s0, s, facing);
  return kit.build();
}
