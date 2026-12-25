/** Things that give way to a car: fences, hedges, mailboxes, bins, signs, lamp posts and poles. They never slow the chase's
 * driver model, so the physics and the suspect's route planning do not know about them. */
import type { Put } from './rings';
import { rectDistance } from './path';

export type Stuff = 'wood' | 'hedge' | 'metal' | 'plastic';

export interface Breakable {
  readonly x: number; readonly z: number;
  /** Half extents along the box's own X and Z. */
  readonly hw: number; readonly hd: number;
  readonly yaw: number;
  readonly height: number;
  readonly colour: number;
  readonly kind: Stuff;
  /** What is drawn for it, hidden once it breaks. */
  readonly parts: readonly (readonly [Put, number])[];
  /** The share of its speed a car keeps after going through it. */
  readonly keep?: number;
  /** Called as it breaks, with the way the car was going (m/s), and as it is put back. */
  broken?(vx: number, vz: number): void;
  mended?(): void;
}

const CELL = 16;
const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

export interface Breakables {
  add(thing: Breakable): void;
  /** Takes away and returns everything within `reach` of a point. */
  smash(x: number, z: number, reach: number): readonly Breakable[];
  /** Puts everything back. True if anything had broken. */
  restore(): boolean;
}

export function createBreakables(): Breakables {
  const cells = new Map<number, Breakable[]>();
  const broken = new Set<Breakable>();
  return {
    add(thing) {
      const k = key(Math.floor(thing.x / CELL), Math.floor(thing.z / CELL));
      const list = cells.get(k);
      if (list) list.push(thing);
      else cells.set(k, [thing]);
    },
    smash(x, z, reach) {
      const found: Breakable[] = [];
      const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
      for (let i = ci - 1; i <= ci + 1; i++) {
        for (let j = cj - 1; j <= cj + 1; j++) {
          for (const thing of cells.get(key(i, j)) ?? []) {
            if (broken.has(thing) || rectDistance(x, z, thing.x, thing.z, thing.hw, thing.hd, thing.yaw).distance > reach) continue;
            broken.add(thing);
            for (const [put, id] of thing.parts) put.hide(id);
            found.push(thing);
          }
        }
      }
      return found;
    },
    restore() {
      if (!broken.size) return false;
      for (const thing of broken) {
        for (const [put, id] of thing.parts) put.hide(id, false);
        thing.mended?.();
      }
      broken.clear();
      return true;
    },
  };
}
