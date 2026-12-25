/** A suspect who only shuffles to and fro in front of the cruiser has been stopped, even if never quite still. */

/** Seconds of getting nowhere before they give up. */
export const PINNED = 10;
/** Further than this from where it began, m, and they are getting away after all. */
const ROOM = 8;
/** How close the cruiser has to stay, m between the cars' middles. */
const BESIDE = 9;

export function createPin() {
  let from: { readonly x: number; readonly z: number } | null = null;
  let seconds = 0;
  return {
    /** Whether they have been kept on the spot for long enough. */
    step({ x, z }: { readonly x: number; readonly z: number }, gap: number, dt: number): boolean {
      if (gap > BESIDE || !from || Math.hypot(x - from.x, z - from.z) > ROOM) {
        from = gap > BESIDE ? null : { x, z };
        seconds = 0;
      } else seconds += dt;
      return seconds > PINNED;
    },
  };
}
