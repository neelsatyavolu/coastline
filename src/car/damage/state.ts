/**
 * How battered each side of the car is, for show only: handling never changes.
 * Pure. Nothing is added while the car drives itself, and no repair is given
 * while a chase is on. Switched off, the car stays whole.
 */
import { clamp } from '../../core/math';
import type { GameEvent } from '../../game/events';

export type Side = 'front' | 'rear' | 'left' | 'right';

/** 0 untouched to 1 wrecked, for each side. */
export type Damage = Readonly<Record<Side, number>>;

export interface Bump {
  /** The side of the car that was struck. */
  readonly side: Side;
  /** Closing speed, m/s. */
  readonly speed: number;
}

export const NO_DAMAGE: Damage = { front: 0, rear: 0, left: 0, right: 0 };
/** Closing speeds that begin to mark a panel and that wreck it in one blow, m/s. */
export const DENT_SPEED = 4;
export const FULL_SPEED = 35;
/** Reports on one side closer together than this are the same contact, s. */
const SAME_CONTACT = 0.5;

const worth = (speed: number): number => clamp((speed - DENT_SPEED) / (FULL_SPEED - DENT_SPEED), 0, 1);

const add = (damage: Damage, side: Side, amount: number): Damage =>
  // Not `amount <= 0`: this also refuses NaN.
  (amount > 0 ? { ...damage, [side]: Math.min(1, damage[side] + amount) } : damage);

export const addDamage = (damage: Damage, side: Side, closingSpeed: number): Damage =>
  add(damage, side, worth(closingSpeed));

/** The side of a car with this heading that faces the world direction (dx, dz). */
export function sideOf(heading: number, dx: number, dz: number): Side {
  const forward = dx * Math.sin(heading) - dz * Math.cos(heading);
  const right = dx * Math.cos(heading) + dz * Math.sin(heading);
  if (Math.abs(forward) >= Math.abs(right)) return forward >= 0 ? 'front' : 'rear';
  return right > 0 ? 'right' : 'left';
}

export interface DamageKeeper {
  readonly damage: Damage;
  /** One frame: what the car struck and what happened. */
  step(bumps: readonly Bump[], happened: readonly GameEvent[], dt: number, selfDriving: boolean): void;
  /** Mends the car if it may be, and says which. */
  repair(): 'repaired' | 'chase' | 'none';
  /** Switching off mends the car at once, chase or not, and keeps it whole. */
  setEnabled(on: boolean): void;
  /** A fresh car and no chase, as at the start of a drive. */
  reset(): void;
}

export function createDamageKeeper(): DamageKeeper {
  let damage = NO_DAMAGE;
  let chased = false;
  let enabled = true;
  let time = 0;
  let contacts: Partial<Record<Side, { readonly time: number; readonly speed: number }>> = {};

  const strike = ({ side, speed }: Bump): void => {
    const last = contacts[side];
    const same = last !== undefined && time - last.time < SAME_CONTACT;
    // Within one contact only a harder blow than before adds anything.
    damage = add(damage, side, worth(speed) - (same ? worth(last.speed) : 0));
    contacts = { ...contacts, [side]: { time, speed: same ? Math.max(speed, last.speed) : speed } };
  };

  return {
    get damage() { return damage; },
    step(bumps, happened, dt, selfDriving) {
      if (!(dt > 0)) return;
      time += dt;
      for (const { type } of happened) {
        if (type === 'wanted') chased = true;
        else if (type === 'escaped' || type === 'busted') chased = false;
      }
      if (enabled && !selfDriving) bumps.forEach(strike);
    },
    repair() {
      if (damage === NO_DAMAGE) return 'none';
      if (chased) return 'chase';
      damage = NO_DAMAGE;
      contacts = {};
      return 'repaired';
    },
    setEnabled(on) {
      enabled = on;
      if (on) return;
      damage = NO_DAMAGE;
      contacts = {};
    },
    reset() {
      damage = NO_DAMAGE;
      chased = false;
      contacts = {};
    },
  };
}
