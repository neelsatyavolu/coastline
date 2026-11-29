/**
 * Health in a shared drive. Each browser keeps only its own: hits take it away,
 * at nothing the car is wrecked, and a moment later it is back, whole and for a
 * short while untouchable.
 */
import type { Side } from '../car/damage/state';

export const FULL = 100;
/** Seconds a wreck lies there, and seconds after it in which nothing can touch it. */
export const WRECK_FOR = 4;
export const SAFE_FOR = 3;
/** Closing speed below which nothing is taken, m/s, and health per m/s above it. */
const SHRUGGED = 3;
const PER_SPEED = 2.4;
/** The nose is built to crumple; a flank is not. */
const WEAKNESS: Readonly<Record<Side, number>> = { front: 0.6, rear: 1, left: 1.35, right: 1.35 };
/** Hits on one side closer together than this are one contact, s. */
const SAME_CONTACT = 0.5;
/** A wreck is credited to whoever hit within this long before it, s. */
const CREDIT_FOR = 3;

/** Health a hit at `speed` m/s takes from this side. */
export const hurt = (speed: number, side: Side): number => Math.max(0, speed - SHRUGGED) * PER_SPEED * WEAKNESS[side];

export type HealthChange = { readonly type: 'wrecked'; readonly by: number } | { readonly type: 'back' };

export interface Health {
  readonly health: number;
  readonly wrecked: boolean;
  /** Just back from a wreck, so not to be touched. */
  safe(time: number): boolean;
  /** Takes `amount` for a hit on `side`, from the player in seat `by` (0 for a barrier). */
  hit(amount: number, side: Side, by: number, time: number): void;
  /** What has just changed, once each. */
  step(time: number): HealthChange | null;
}

export function createHealth(): Health {
  let health = FULL;
  let wreckedAt: number | null = null;
  let told = false;
  let safeUntil = -Infinity;
  let rammer = { by: 0, time: -Infinity };
  let contacts: Partial<Record<Side, { readonly time: number; readonly amount: number }>> = {};

  return {
    get health() { return health; },
    get wrecked() { return wreckedAt !== null; },
    safe: (time) => time < safeUntil,
    hit(amount, side, by, time) {
      if (wreckedAt !== null || time < safeUntil || !(amount > 0)) return;
      if (by > 0) rammer = { by, time };
      const last = contacts[side];
      const same = last !== undefined && time - last.time < SAME_CONTACT;
      // Within one contact only a harder blow than before takes anything more.
      health = Math.max(0, health - Math.max(0, amount - (same ? last.amount : 0)));
      contacts = { ...contacts, [side]: { time, amount: same ? Math.max(amount, last.amount) : amount } };
      if (health === 0) wreckedAt = time;
    },
    step(time) {
      if (wreckedAt === null) return null;
      if (time - wreckedAt >= WRECK_FOR) {
        health = FULL;
        wreckedAt = null;
        told = false;
        contacts = {};
        rammer = { by: 0, time: -Infinity };
        safeUntil = time + SAFE_FOR;
        return { type: 'back' };
      }
      if (told) return null;
      told = true;
      return { type: 'wrecked', by: wreckedAt - rammer.time <= CREDIT_FOR ? rammer.by : 0 };
    },
  };
}
