/** Shape of the coast around the road: pure functions of road coordinates. */
import { clamp01, lerp, smoothstep } from '../core/math';
import { fbm2, noise1, noise2, ridged2 } from '../core/noise';
import { ROAD_HALF_WIDTH, roadSurfaceOffset, roadY } from './road';
import { requiredShelf, siteInfluence, type Site } from './sites';
import {
  BEACH_FOOT, FALLS_FOOT, FALLS_HEIGHT, FALLS_TOP, beachHeight, coveFactor, creekS, strataLedges,
} from './geology/coast';
import { rideHeight, TOWN_HEIGHT } from '../patrol/town/ground';
import { patrolRoad } from './roadProfile';
import { narrow } from './lanes';
import { BRIDGE_SPACING, bridgeInCell, onBridge } from './bridges';
import { TUNNEL_COVER, tunnelCover } from './tunnels';
import { TOWN_DEPTH, townWeight } from './towns';

export const SEA_LEVEL = 0;
/** Where the shoulder ends and natural ground begins. */
export const SHOULDER = ROAD_HALF_WIDTH + 0.4;

export const BRIDGE_DEPTH = 24;

export { BRIDGE_SPACING, bridgeInCell, onBridge, type Bridge } from './bridges';

/** 0 on solid ground, 1 over the middle of a canyon. */
export function canyonFactor(s: number): number {
  const bridge = bridgeInCell(Math.floor(s / BRIDGE_SPACING));
  return smoothstep(bridge.halfSpan + 16, bridge.halfSpan - 22, Math.abs(s - bridge.centre));
}

export interface CoastShape {
  /** Width of the grassy shelf between the road and the cliff edge. */
  readonly bluff: number;
  /** Horizontal run of the cliff face. */
  readonly cliff: number;
}

export function coastShape(s: number): CoastShape {
  const headland = Math.max(0, noise1(s / 270, 21));
  const smooth = 3.2 + 95 * Math.pow(headland, 1.6) + 4.5 * (noise1(s / 53, 22) + 1);
  // A ragged lip of small points and bites, only where the shelf has room to spare.
  const ragged = (noise1(s / 17, 24) * 3.2 + noise1(s / 6.3, 25) * 1.3) * smoothstep(5, 14, smooth);
  const bluff = smooth + ragged;
  const cliff = 11 + 12 * clamp01(0.5 + noise1(s / 91, 23));
  // Where a landmark widens the shelf its edge still needs bites out of it.
  // A tunnel's headland, and a town's promenade, need a broad shelf over the sea cliff.
  const shelf = Math.max(requiredShelf(s, bluff), 15 * tunnelCover(s), 19 * townWeight(s));
  const bites = ((noise1(s / 14, 28) + 1) * 2.4 + (noise1(s / 5.5, 29) + 1)) * smoothstep(0, 4, shelf - bluff);
  return { bluff: shelf + bites, cliff };
}

/** Height of the rock cut beside the inland shoulder. */
export const cutHeight = (s: number): number => Math.max(
  Math.max(0, noise1(s / 170, 31) - 0.08) * 22 * (1 - canyonFactor(s)) * (1 - townWeight(s)),
  TUNNEL_COVER * tunnelCover(s),
);

/** The seaward side of a tunnel's headland: a rock wall beside the road, then a crest falling to the cliff. */
function tunnelShoulder(s: number, d: number): number {
  const cover = tunnelCover(s);
  if (cover <= 0) return 0;
  return cover * (TUNNEL_COVER * smoothstep(1.8, 4.6, d) + 5 * smoothstep(4.6, 10, d) - Math.max(0, d - 10) * 0.7);
}

function seaSideHeight(s: number, d: number, base: number): number {
  const { bluff, cliff } = coastShape(s);
  const bumps = fbm2(s / 17, d / 17, 3, 41);
  // Gullies and slumps bite down into a wide shelf's lip, so no cliff top is ruler-flat.
  const gully = smoothstep(0, 0.6, noise1(s / 13, 26)) * 2.4 + Math.max(0, noise1(s / 4.7, 27)) * 0.9;
  const notch = gully * smoothstep(bluff - 5.5, bluff, Math.min(d, bluff)) * smoothstep(7, 13, bluff);
  // Knuckles of rock along the brink of a broad headland break its level skyline.
  const crest = Math.max(0, ridged2(s / 12.5, d / 8, 2, 52) - 0.45) * 5.2
    * smoothstep(bluff - 8, bluff - 1.5, Math.min(d, bluff)) * smoothstep(13, 22, bluff);
  const shelfY = base - 0.18 - Math.min(d, bluff) * 0.055 + bumps * smoothstep(1.5, 9, d) * 1.7 - notch + crest
    + tunnelShoulder(s, Math.min(d, bluff));
  if (d <= bluff) return shelfY;
  const t = (d - bluff) / cliff;
  let height = SEA_LEVEL - 2.5 - Math.min(10, (t - 1) * 6);
  if (t < 1) {
    // Steep upper face stepped into ledges, and a talus foot.
    const fall = 1 - Math.pow(1 - t, 2.1);
    const crags = (ridged2(s / 15, d / 9, 3, 42) - 0.55) * 6.5 * Math.sin(Math.PI * t);
    height = strataLedges(s, lerp(shelfY, SEA_LEVEL - 2.5, fall), Math.sin(Math.PI * t)) + crags;
  }
  const cove = t > BEACH_FOOT * 0.6 ? coveFactor(s) : 0;
  if (cove <= 0) return height;
  const beach = Math.max(SEA_LEVEL - 4, beachHeight(s, d - bluff - cliff * BEACH_FOOT));
  return lerp(height, Math.max(height, beach), cove * smoothstep(BEACH_FOOT * 0.6, BEACH_FOOT, t));
}

function landSideHeight(s: number, d: number, base: number): number {
  // No ditch inside a tunnel: the floor runs level into the foot of the wall.
  const open = 1 - smoothstep(0.9, 1, tunnelCover(s));
  const ditch = -0.5 * smoothstep(1.2, 2.6, d) * smoothstep(5, 3.2, d) * open;
  const cut = cutHeight(s);
  const ramp = cut * smoothstep(3.6, 5.4 + cut * 0.5, d);
  const face = cut > 1.5 ? strataLedges(s * 1.7, ramp * 1.9, smoothstep(1.5, 4, cut) * Math.sin(Math.PI * ramp / cut)) / 1.9 : ramp;
  // Nothing finer along the road than the mesh rows can hold, or it turns into slanted stripes.
  const faceRoughness = (ridged2(s / 14, d / 5, 2, 43) - 0.5) * Math.min(cut, 7) * 0.5
    * smoothstep(3.4, 6, d) * smoothstep(24, 10, d);
  const massif = clamp01(0.52 + 1.1 * fbm2(s / 620, d / 540, 2, 44));
  // Skyline crests are rounded and broken up; knife folds there read as pyramids.
  const skyline = smoothstep(110, 250, d);
  const ridges = 0.55 + 0.85 * ridged2(s / 210 + d / 900, d / 150, 4, 45, 0.42 * skyline)
    - 0.13 * skyline + fbm2(s / 64, d / 55, 3, 49) * 0.2 * skyline;
  const hills = (22 + 125 * massif) * smoothstep(12, 300, d) * ridges;
  // A cut is blasted through a spur, so above its brink the hillside carries on
  // climbing instead of leaving a level-topped fin of rock beside the road.
  const brink = 5.4 + cut * 0.5;
  const spur = cut * 1.6 * smoothstep(1.5, 8, cut) * smoothstep(brink - 2, brink + 70, d);
  const rolling = fbm2(s / 46, d / 46, 3, 46) * 5.5 * smoothstep(7, 34, d);
  const tufts = noise2(s / 6.5, d / 6.5, 47) * 0.28 * smoothstep(3.5, 8, d);
  return base - 0.14 + ditch + face + faceRoughness + Math.max(hills, spur) + rolling + tufts;
}

/** Height of the level ground under a landmark. */
export function siteGround(site: Site): number {
  return site.u > 0 ? roadY(site.s) - 0.6 - site.u * 0.04 : roadY(site.s) + 1.2 + (-site.u - 20) * 0.09;
}

/** Ground height at distance `s`, `u` metres right of the road centre. */
export function terrainHeight(s: number, u: number): number {
  if (patrolRoad) return TOWN_HEIGHT;
  const base = roadY(s) + roadSurfaceOffset(s, u);
  const side = Math.abs(u);
  const d = Math.max(0, side - SHOULDER);
  let height: number;
  if (side <= SHOULDER) height = base - 0.09;
  else if (u > 0) height = seaSideHeight(s, d, base);
  else height = landSideHeight(s, d, base);
  if (side > SHOULDER + 4) {
    const { weight, site } = siteInfluence(s, u);
    // Levelling stops short of the cliff edge, or it squares the headland into a block.
    const inland = u > 0 ? smoothstep(coastShape(s).bluff + 1.5, coastShape(s).bluff - 4.5, d) : 1;
    if (site) height = lerp(height, siteGround(site), weight * inland);
  }
  const town = townWeight(s);
  if (town > 0) {
    // Streets and yards are level with the road; the promenade stops short of the cliff edge.
    const level = u < 0 ? smoothstep(TOWN_DEPTH + 22, TOWN_DEPTH, d) : smoothstep(16, 13, d);
    height = lerp(height, base - 0.12 + d * 0.006, town * level);
  }
  const canyon = canyonFactor(s);
  if (canyon > 0) {
    // The creek bed falls away towards the sea and climbs back up inland.
    const reach = smoothstep(-210, -15, u);
    const channel = Math.abs(s - creekS(bridgeInCell(Math.floor(s / BRIDGE_SPACING)).centre, u));
    const meander = noise2(s / 15, u / 15, 48) * 4 * smoothstep(2, 12, channel) - 0.8 * smoothstep(5, 1.5, channel);
    // A rock step inland gives the creek its waterfall.
    const falls = FALLS_HEIGHT * smoothstep(FALLS_FOOT, FALLS_TOP, u);
    // The bed stays just clear of the tide until the creek leaves the cliff.
    const bed = Math.max(1.3, roadY(s) - BRIDGE_DEPTH - Math.max(0, u - 10) * 0.1);
    const floor = bed + meander * (u > -20 ? 0.35 : 1) + falls;
    height = lerp(height, Math.min(height, floor), canyon * reach);
    // Bedded ledges and ribs on the walls, kept well below the deck and above the creek and beach.
    const cut = canyon * reach;
    const wall = smoothstep(0.04, 0.3, cut) * smoothstep(0.99, 0.75, cut)
      * smoothstep(4, 7, height) * smoothstep(4, 10, base - height);
    if (wall > 0) {
      const ribs = (ridged2(s / 11 + u / 47, u / 13, 2, 54) - 0.5) * 4.6;
      height = strataLedges(s, height, wall) + ribs * wall;
    }
  }
  return height;
}

/**
 * Height the car rides on: the paved road, its verges, or open ground. Takes the
 * real offset `u`; the ground itself is shaped on the narrow road's offsets.
 */
export function surfaceHeight(s: number, real: number): number {
  if (patrolRoad) return TOWN_HEIGHT + rideHeight(real, -s);
  const u = narrow(s, real);
  const paved = roadY(s) + roadSurfaceOffset(s, u);
  const blend = smoothstep(SHOULDER, SHOULDER + 1.6, Math.abs(u));
  return blend <= 0 || onBridge(s) ? paved : lerp(paved, terrainHeight(s, u), blend);
}
