/**
 * Which ways out of where the player is are shut. Front and back take a police
 * car; a side takes a police car or a barrier. All four shut is boxed in.
 * Left and right are the player's looking up the road.
 */
import { landLimit } from '../car/barriers';
import type { Player } from '../traffic/sim/state';
import { barrierSea } from '../world/lanes';
import { reachOf, type Unit } from './driver';

export interface Sides {
  readonly front: boolean;
  readonly back: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export const OPEN: Sides = { front: false, back: false, left: false, right: false };

/** Clear road ahead or behind that is still too little to drive out of, metres. */
const END_ROOM = 3.5;
/** The same beside the car, to another car and to a barrier. */
const SIDE_ROOM = 1.8;
const WALL_ROOM = 1.6;

export function closedSides(player: Player, units: readonly Unit[]): Sides {
  // Facing either way along the road, "front" is the way the car's nose would take it.
  const way = player.vs < -0.5 ? -1 : 1;
  let front = false;
  let back = false;
  let left = player.u - player.halfWidth - landLimit(player.s) <= WALL_ROOM;
  let right = barrierSea(player.s) - player.u - player.halfWidth <= WALL_ROOM;
  for (const unit of units) {
    if (unit.role === 'leave') continue;
    const size = reachOf(unit);
    const ds = (unit.s - player.s) * way;
    const du = unit.u - player.u;
    const along = Math.abs(ds) - player.halfLength - size.along;
    const across = Math.abs(du) - player.halfWidth - size.across;
    if (across < 0.4 && along <= END_ROOM) {
      if (ds > 0) front = true;
      else back = true;
    } else if (along < -1 && across <= SIDE_ROOM) {
      if (du > 0) right = true;
      else left = true;
    }
  }
  return { front, back, left, right };
}

export const boxedIn = (sides: Sides): boolean => sides.front && sides.back && sides.left && sides.right;
