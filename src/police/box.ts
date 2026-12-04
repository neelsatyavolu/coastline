/**
 * Which ways out of where the player is are shut. Front and back take a police
 * car or a stopped vehicle; a side takes a police car, a barrier or a stopped vehicle. All four shut
 * is boxed in.
 * The sides are named as the player's car faces: `facing` is 1 up the road, -1 down it.
 */
import { landLimit } from '../car/barriers';
import { halfLength, halfWidth, type Player, type Vehicle } from '../traffic/sim/state';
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
/** Room beside a stopped vehicle that is still no way out, and how slow counts as stopped, m/s. */
const PARKED_ROOM = 2;
const STOPPED = 1;

export function closedSides(
  player: Player, units: readonly Unit[], facing: 1 | -1 = 1, around: readonly Vehicle[] = [],
): Sides {
  let front = false;
  let back = false;
  let left = player.u - player.halfWidth - landLimit(player.s) <= WALL_ROOM;
  let right = barrierSea(player.s) - player.u - player.halfWidth <= WALL_ROOM;
  for (const unit of units) {
    if (unit.role === 'leave') continue;
    const size = reachOf(unit);
    const ds = unit.s - player.s;
    const du = unit.u - player.u;
    const along = Math.abs(ds) - player.halfLength - size.along;
    const across = Math.abs(du) - player.halfWidth - size.across;
    // In line with the player, not pressed against its side.
    if (across < 0.4 && along <= END_ROOM && along >= -1) {
      if (ds > 0) front = true;
      else back = true;
    } else if (along < -1 && across <= SIDE_ROOM) {
      if (du > 0) right = true;
      else left = true;
    }
  }
  for (const car of around) {
    if (car.v > STOPPED) continue;
    const du = car.u - player.u;
    const along = Math.abs(car.s - player.s) - player.halfLength - halfLength(car);
    const across = Math.abs(du) - player.halfWidth - halfWidth(car);
    if (along < -1 && across >= 0 && across <= PARKED_ROOM) {
      if (du > 0) right = true;
      else left = true;
    } else if (across < 0.4 && along >= -1 && along <= END_ROOM) {
      // Nose to tail with a stopped vehicle: that end is as shut as by a police car.
      if (car.s > player.s) front = true;
      else back = true;
    }
  }
  return facing > 0 ? { front, back, left, right } : { front: back, back: front, left: right, right: left };
}

export const boxedIn = (sides: Sides): boolean => sides.front && sides.back && sides.left && sides.right;

/** Three of the four ways out are shut. */
export const hemmedIn = (sides: Sides): boolean => [sides.front, sides.back, sides.left, sides.right].filter(Boolean).length === 3;
