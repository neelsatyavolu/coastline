/**
 * Who takes which place round the player: the first places in order are shared
 * out among the units nearby with the least driving in all, so a unit that has
 * got ahead stays there instead of circling back.
 */
import type { Player } from '../traffic/sim/state';
import { placeFor, type Unit } from './driver';

/** Units further off than this keep their places until they arrive, metres. */
const NEARBY = 90;
/** A unit is this much keener on the place it already has, so places do not swap about. */
const KEEP = 8;
/** A metre across the road is this much harder to make up than a metre along it. */
const ACROSS = 3;
/** Places 0 to 3: behind, ahead and either side. */
const ESSENTIAL = 4;

export function assignPlaces(units: readonly Unit[], quarry: Player): readonly Unit[] {
  const near = units.filter((u) => u.role === 'chase' && Math.abs(u.s - quarry.s) <= NEARBY);
  if (near.length === 0) return units;
  const way: 1 | -1 = Math.abs(quarry.vs) > 1.5 ? (quarry.vs > 0 ? 1 : -1) : Math.cos(near[0]!.yaw) >= 0 ? 1 : -1;
  // Places held by units still on their way are theirs.
  const reserved = new Set(units.filter((u) => u.role === 'chase' && !near.includes(u)).map((u) => u.slot));
  const slots: number[] = [];
  for (let slot = 0; slots.length < near.length; slot++) if (!reserved.has(slot)) slots.push(slot);
  const places = new Map<number, number>();
  // The four places that shut the box are shared out first; spare cars take what is left.
  let free = near;
  for (const wanted of [slots.filter((slot) => slot < ESSENTIAL), slots.filter((slot) => slot >= ESSENTIAL)]) {
    const costs = wanted.map((slot) => {
      const at = placeFor(slot, quarry, way);
      return free.map((unit) => Math.abs(unit.s - at.s) + Math.abs(unit.u - at.u) * ACROSS + (unit.slot === slot ? 0 : KEEP));
    });
    const chosen = cheapest(costs);
    chosen.forEach((column, row) => places.set(free[column]!.id, wanted[row]!));
    free = free.filter((unit) => !places.has(unit.id));
  }
  return units.map((u) => (places.has(u.id) && places.get(u.id) !== u.slot ? { ...u, slot: places.get(u.id)! } : u));
}

/** The column for each row that costs least in all; there are never more than a handful. */
function cheapest(costs: readonly (readonly number[])[]): number[] {
  let best: number[] = [];
  let least = Infinity;
  const taken = new Set<number>();
  const pick: number[] = [];
  const walk = (row: number, total: number): void => {
    if (total >= least) return;
    if (row === costs.length) {
      least = total;
      best = [...pick];
      return;
    }
    for (let column = 0; column < costs[row]!.length; column++) {
      if (taken.has(column)) continue;
      taken.add(column);
      pick.push(column);
      walk(row + 1, total + costs[row]![column]!);
      pick.pop();
      taken.delete(column);
    }
  };
  walk(0, 0);
  return best;
}
