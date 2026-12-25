/**
 * Where the road runs through a headland in a tunnel. A leaf of the road's
 * shape: placed clear of bridges, sharp bends and landmarks, and `./lanes`
 * keeps every tunnel and its approaches to one lane each way.
 */
import { patrolRoad } from './roadProfile';
import { smoothstep } from '../core/math';
import { hash } from '../core/noise';
import { BEND_SPACING, bendInCell } from './bends';
import { BRIDGE_SPACING, bridgeInCell, bridgeReach } from './bridges';
import { siteInCell } from './sites';

export const TUNNEL_SPACING = 6100;
/** Length of the cutting that leads up to each portal. */
export const TUNNEL_APPROACH = 70;
/** Depth of the cutting at the portals, metres above the road. */
export const TUNNEL_COVER = 13;
/** How far `tunnelAt` takes to go from 0 at a portal to 1. */
const DEPTH = 40;
/** Clearance from a bridge, a sharp bend or a landmark to the cuttings. */
const CLEAR = 120;
const TRIES = 50;
const STEP = 60;

export interface Tunnel {
  /** Portal where traffic going up the road enters. */
  readonly start: number;
  readonly end: number;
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
  for (let c = Math.floor(a / 620) - 1; c <= Math.floor(b / 620) + 1; c++) {
    const site = siteInCell(c);
    const reach = site.radius * 1.7 + 30;
    if (site.s + reach > a && site.s - reach < b) return true;
  }
  return false;
};

const tunnels = new Map<number, Tunnel | null>();

/** The tunnel in a stretch of road, if one fits there. */
export function tunnelInCell(cell: number): Tunnel | null {
  if (patrolRoad) return null;
  let tunnel = tunnels.get(cell);
  if (tunnel !== undefined) return tunnel;
  tunnel = null;
  if (cell >= 1) {
    const length = 170 + hash(cell, 1302) * 190;
    const first = cell * TUNNEL_SPACING + 900 + hash(cell, 1301) * 2400;
    for (let i = 0; i < TRIES && !tunnel; i++) {
      const start = first + i * STEP;
      const end = start + length;
      if (!blocked(start - TUNNEL_APPROACH, end + TUNNEL_APPROACH)) tunnel = { start, end };
    }
  }
  tunnels.set(cell, tunnel);
  return tunnel;
}

/** The tunnel whose cuttings or bore cover `s`, if any. */
export function tunnelNear(s: number): Tunnel | null {
  // A tunnel can be pushed past the end of its own cell, so the one before is asked too.
  const cell = Math.floor(s / TUNNEL_SPACING);
  for (const c of [cell, cell - 1]) {
    const tunnel = tunnelInCell(c);
    if (tunnel && s > tunnel.start - TUNNEL_APPROACH && s < tunnel.end + TUNNEL_APPROACH) return tunnel;
  }
  return null;
}

/** Tunnels whose cuttings reach into `[from, to)`. */
export function tunnelsBetween(from: number, to: number): Tunnel[] {
  const out: Tunnel[] = [];
  for (let c = Math.floor(from / TUNNEL_SPACING) - 1; c <= Math.floor(to / TUNNEL_SPACING); c++) {
    const tunnel = tunnelInCell(c);
    if (tunnel && tunnel.end + TUNNEL_APPROACH > from && tunnel.start - TUNNEL_APPROACH < to) out.push(tunnel);
  }
  return out;
}

/** 0 outside a tunnel, rising to 1 deep inside it. */
export function tunnelAt(s: number): number {
  const tunnel = tunnelNear(s);
  if (!tunnel) return 0;
  const half = (tunnel.end - tunnel.start) / 2;
  const depth = Math.min(DEPTH, half);
  return smoothstep(tunnel.start, tunnel.start + depth, s) * smoothstep(tunnel.end, tunnel.end - depth, s);
}

/** True between the portals. */
export function inTunnel(s: number): boolean {
  const tunnel = tunnelNear(s);
  return tunnel !== null && s >= tunnel.start && s <= tunnel.end;
}

/** How much of the headland stands over the road: 1 in the bore, falling to 0 down each cutting. */
export function tunnelCover(s: number): number {
  const tunnel = tunnelNear(s);
  if (!tunnel) return 0;
  return smoothstep(tunnel.start - TUNNEL_APPROACH, tunnel.start, s) * smoothstep(tunnel.end + TUNNEL_APPROACH, tunnel.end, s);
}
