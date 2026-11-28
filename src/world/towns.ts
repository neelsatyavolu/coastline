/**
 * Where the road passes through a small coastal town, with a petrol station
 * on the way in. A leaf of the road's shape, placed clear of bridges, sharp
 * bends, tunnels and landmarks; terrain levels the ground the town stands on.
 */
import { smoothstep } from '../core/math';
import { BEND_SPACING, bendInCell } from './bends';
import { BRIDGE_SPACING, bridgeInCell, bridgeReach } from './bridges';
import { hash } from '../core/noise';
import { siteInCell } from './sites';
import { TUNNEL_APPROACH, tunnelsBetween } from './tunnels';

export const TOWN_SPACING = 8300;
/** The forecourt and its run-in, before the first houses. */
export const STATION_LENGTH = 70;
/** Ground levelled at each end beyond the buildings. */
export const TOWN_FRINGE = 40;
/** Furthest inland (narrow-road offset) that the town levels and builds. */
export const TOWN_DEPTH = 46;
const CLEAR = 90;
const TRIES = 120;
const STEP = 40;

export interface Town {
  /** Start of the petrol station's forecourt. */
  readonly start: number;
  /** First and last frontage of the main street. */
  readonly streetStart: number;
  readonly end: number;
  readonly id: number;
}

const blocked = (a: number, b: number): boolean => {
  for (let c = Math.floor(a / BRIDGE_SPACING) - 1; c <= Math.floor(b / BRIDGE_SPACING) + 1; c++) {
    const bridge = bridgeInCell(c);
    const reach = bridgeReach(bridge) + CLEAR;
    if (bridge.centre + reach > a && bridge.centre - reach < b) return true;
  }
  for (let c = Math.floor(a / BEND_SPACING) - 1; c <= Math.floor(b / BEND_SPACING) + 1; c++) {
    const bend = bendInCell(c);
    if (bend && bend.end + CLEAR > a && bend.start - CLEAR < b) return true;
  }
  if (tunnelsBetween(a - TUNNEL_APPROACH - CLEAR, b + TUNNEL_APPROACH + CLEAR).length > 0) return true;
  for (let c = Math.floor(a / 620) - 1; c <= Math.floor(b / 620) + 1; c++) {
    const site = siteInCell(c);
    const reach = site.radius * 1.4 + 10;
    if (site.s + reach > a && site.s - reach < b) return true;
  }
  return false;
};

const towns = new Map<number, Town | null>();

export function townInCell(cell: number): Town | null {
  let town = towns.get(cell);
  if (town !== undefined) return town;
  town = null;
  if (cell >= 0) {
    const street = 210 + hash(cell, 1402) * 90;
    const first = cell * TOWN_SPACING + 1300 + hash(cell, 1401) * 3000;
    for (let i = 0; i < TRIES && !town; i++) {
      const start = first + i * STEP;
      const end = start + STATION_LENGTH + 20 + street;
      if (!blocked(start - TOWN_FRINGE, end + TOWN_FRINGE)) {
        town = { start, streetStart: start + STATION_LENGTH + 20, end, id: cell };
      }
    }
  }
  towns.set(cell, town);
  return town;
}

/** The town whose levelled ground covers `s`, if any. */
export function townNear(s: number): Town | null {
  // A town can be pushed past the end of its own cell, so the one before is asked too.
  const cell = Math.floor(s / TOWN_SPACING);
  for (const c of [cell, cell - 1]) {
    const town = townInCell(c);
    if (town && s > town.start - TOWN_FRINGE && s < town.end + TOWN_FRINGE) return town;
  }
  return null;
}

export function townsBetween(from: number, to: number): Town[] {
  const out: Town[] = [];
  for (let c = Math.floor(from / TOWN_SPACING) - 1; c <= Math.floor(to / TOWN_SPACING); c++) {
    const town = townInCell(c);
    if (town && town.end + TOWN_FRINGE > from && town.start - TOWN_FRINGE < to) out.push(town);
  }
  return out;
}

/** 1 along the town and its forecourt, falling to 0 across the fringe at each end. */
export function townWeight(s: number): number {
  const town = townNear(s);
  if (!town) return 0;
  return smoothstep(town.start - TOWN_FRINGE, town.start - 10, s) * smoothstep(town.end + TOWN_FRINGE, town.end + 10, s);
}

/**
 * True where the town's buildings, yards and pavements stand, so plants,
 * rocks and roadside furniture keep off. `v` is the narrow-road offset.
 */
export function builtUp(s: number, v: number): boolean {
  if (townWeight(s) < 0.5) return false;
  return (v < -6.2 && v > -TOWN_DEPTH) || (v > 6.2 && v < 15);
}
