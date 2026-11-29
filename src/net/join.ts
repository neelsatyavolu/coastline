/** Where on the road a player starts, so that nobody appears inside anybody. */

/** Metres kept between cars when placing one. */
export const JOIN_ROOM = 10;
const FIRST = 20;
const LOWEST = 5;

/**
 * Distance down the road to put the player in seat `slot`. `others` are the
 * distances of friends already driving, the one to join first.
 */
export function joinSpot(others: readonly number[], slot: number): number {
  const anchor = others[0];
  if (anchor === undefined) return FIRST + (slot - 1) * JOIN_ROOM;
  const clear = (s: number): boolean => s >= LOWEST && others.every((o) => Math.abs(o - s) >= JOIN_ROOM);
  for (let step = 1; ; step++) {
    const behind = anchor - step * JOIN_ROOM;
    if (clear(behind)) return behind;
    const ahead = anchor + step * JOIN_ROOM;
    if (clear(ahead)) return ahead;
  }
}
