/**
 * Speed traps by the road, about every TRAP_SPACING. A pass is one crossing up
 * the road; another counts only after going TRAP_REARM back. The self-driving
 * car uses a pass up without recording it.
 */
import { hash } from '../core/noise';
import { bendNear } from '../world/bends';
import { onBridge } from '../world/terrain';
import { tunnelCover } from '../world/tunnels';

export const TRAP_SPACING = 4000;
export const TRAP_REARM = 100;
const FIRST = 1400;
const SPREAD = 600;
const SHIFT = 40;
/** Further than this in one frame is the car being moved, not driven. */
const MAX_STRIDE = 40;

/** The first place at or after `s` in the open, clear of bridges, tunnels and sharp bends. */
export function openSpot(s: number, margin = 60): number {
  let at = s;
  while (onBridge(at - margin / 2) || onBridge(at) || onBridge(at + margin / 2)
    || tunnelCover(at) > 0 || bendNear(at, margin)) at += SHIFT;
  return at;
}

const places = new Map<number, number>();

/** Distance of trap `index`, counting from 0. */
export function trapAt(index: number): number {
  let at = places.get(index);
  if (at === undefined) {
    at = openSpot(FIRST + index * TRAP_SPACING + (hash(index, 733) - 0.5) * SPREAD);
    places.set(index, at);
  }
  return at;
}

/** The first trap beyond `s`. */
export function nextTrap(s: number): number {
  let index = Math.max(0, Math.floor((s - FIRST) / TRAP_SPACING) - 1);
  while (trapAt(index) <= s) index++;
  return index;
}

export interface TrapWatch {
  /** Where the car was last frame. */
  readonly s: number | null;
  /** The trap whose pass has been used. */
  readonly spent: number | null;
}

export const NO_WATCH: TrapWatch = { s: null, spent: null };

export interface TrapStep {
  readonly watch: TrapWatch;
  /** The speed recorded by a pass in this frame, m/s. */
  readonly speed: number | null;
  /** The trap just crossed, recorded or not. */
  readonly crossed: number | null;
}

export function stepTrap(
  watch: TrapWatch, { s, speed, selfDriving }: { s: number; speed: number; selfDriving: boolean },
): TrapStep {
  const spent = watch.spent !== null && s < trapAt(watch.spent) - TRAP_REARM ? null : watch.spent;
  const quiet: TrapStep = { watch: { s, spent }, speed: null, crossed: null };
  if (watch.s === null || s <= watch.s || s - watch.s > MAX_STRIDE) return quiet;
  const index = nextTrap(watch.s);
  if (s < trapAt(index) || index === spent) return quiet;
  return { watch: { s, spent: index }, speed: selfDriving ? null : speed, crossed: selfDriving ? null : index };
}
