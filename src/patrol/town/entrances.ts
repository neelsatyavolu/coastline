/** Ways in to the parking lots from the street: a dropped kerb across the sidewalk, with no bays painted behind it. */
import { nearestRoad } from './ground';
import { KERB, PROFILES, type Pad, type Town } from './layout';
import type { Put } from './rings';

/** Width of a painted bay, and of an entrance, which takes the place of three. */
export const BAY = 2.8;
export const ENTRANCE = BAY * 3;
/** A lot longer than this has an entrance near each end instead of one in the middle. */
const LONG = 60;
const FROM_END = 14;
/** Tints the concrete to asphalt. */
const ASPHALT = 0x74777b;

/** How far along a lot each entrance's middle is, always the middle of a bay. */
export function entrancesOf(pad: Pad): readonly number[] {
  const out = pad.hw * 2 < LONG ? BAY / 2 : (Math.floor((pad.hw - FROM_END) / BAY) + 0.5) * BAY;
  return out === BAY / 2 ? [out] : [-out, out];
}

/** Lays them, and says where they meet the sidewalk, to be kept clear. */
export function plantEntrances(t: Town, slabs: Put, aprons: Put): [number, number][] {
  const mouths: [number, number][] = [];
  for (const pad of t.pads) {
    const c = Math.cos(pad.yaw), s = Math.sin(pad.yaw);
    for (const across of entrancesOf(pad)) {
      const at = (along: number, out: number) => [pad.x + c * along + s * out, pad.z - s * along + c * out] as const;
      const [ex, ez] = at(across, pad.hd);
      const hit = nearestRoad(ex, ez, 40);
      if (!hit) continue;
      const { kerb, walk } = PROFILES[t.roads[hit.road]!.cls];
      // Across the sidewalk, from the lot to the kerb.
      const run = hit.distance - kerb;
      const [gx, gz] = at(across, pad.hd + run / 2);
      slabs(gx, 0, gz, ENTRANCE, KERB + 0.012, run, pad.yaw, ASPHALT);
      const [kx, kz] = at(across, pad.hd + run);
      aprons(kx, 0, kz, ENTRANCE, 1, 1, pad.yaw, ASPHALT);
      for (const along of [-3, 0, 3]) mouths.push([...at(across + along, pad.hd + hit.distance - walk)]);
    }
  }
  return mouths;
}
