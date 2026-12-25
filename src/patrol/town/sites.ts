/**
 * Finds room beside the main roads for the town's landmarks, parks and vineyards. It runs after
 * the rest of the town is laid out and draws no random numbers from it, so nothing else moves.
 */
import { hash } from '../../core/noise';
import { PROFILES, type Lot, type Pad, type Town, type Tree } from './layout';
import { facing, rectDistance, sampleAt } from './path';

export type SiteKind = 'police' | 'fire' | 'school' | 'church' | 'library' | 'gas' | 'diner' | 'tower'
  | 'playground' | 'court' | 'vineyard';

/** A solid box in a site's own frame: centre and half extents. */
type Solid = readonly [x: number, z: number, hw: number, hd: number];

interface Plan {
  readonly kind: SiteKind;
  readonly count: number;
  /** Half width along the road, and half depth of what stands behind the lot. */
  readonly hw: number; readonly hd: number;
  /** Depth of the parking lot in front; 0 for none. */
  readonly lot: number;
  /** Least distance between two of a kind (m). */
  readonly apart: number;
  readonly paved?: boolean;
  readonly solids: readonly Solid[];
}

export interface Site {
  readonly kind: SiteKind;
  readonly x: number; readonly z: number;
  readonly hw: number; readonly hd: number;
  readonly yaw: number;
  readonly paved: boolean;
  readonly seed: number;
  /** From the front of the site to the edge of the sidewalk, crossed by the way in. */
  readonly front: number;
  readonly solids: readonly { readonly x: number; readonly z: number; readonly hw: number; readonly hd: number; readonly yaw: number }[];
}

const LOT = 18;
const PLANS: readonly Plan[] = [
  { kind: 'police', count: 1, hw: 19, hd: 9, lot: LOT, apart: 0, solids: [[0, 0, 17, 8]] },
  { kind: 'school', count: 2, hw: 34, hd: 14, lot: LOT, apart: 1500, solids: [[0, -2, 32, 8], [-23, 6, 9, 7]] },
  { kind: 'fire', count: 2, hw: 14, hd: 9, lot: LOT, apart: 1500, solids: [[0, 0, 12, 8]] },
  { kind: 'library', count: 1, hw: 15, hd: 9, lot: LOT, apart: 0, solids: [[0, -1, 13, 7]] },
  { kind: 'gas', count: 6, hw: 16, hd: 14, lot: 0, apart: 700, paved: true, solids: [[0, -9, 10, 4.5], [-5, 4, 0.5, 2.2], [5, 4, 0.5, 2.2]] },
  { kind: 'church', count: 3, hw: 13, hd: 14, lot: LOT, apart: 900, solids: [[0, -1, 6, 11], [0, 11.5, 2, 2]] },
  { kind: 'diner', count: 4, hw: 14, hd: 7, lot: LOT, apart: 700, solids: [[0, 0, 11, 4.8]] },
  { kind: 'tower', count: 3, hw: 8, hd: 8, lot: 0, apart: 1300, solids: [[-4, -4, 0.4, 0.4], [4, -4, 0.4, 0.4], [4, 4, 0.4, 0.4], [-4, 4, 0.4, 0.4], [0, 0, 0.7, 0.7]] },
  { kind: 'playground', count: 7, hw: 24, hd: 17, lot: 0, apart: 500, solids: [[-9, 0, 1.6, 1.6]] },
  { kind: 'court', count: 5, hw: 18, hd: 12, lot: 0, apart: 500, paved: true, solids: [[-14, 0, 0.2, 0.2], [14, 0, 0.2, 0.2]] },
  { kind: 'vineyard', count: 90, hw: 36, hd: 26, lot: 0, apart: 0, solids: [] },
  { kind: 'vineyard', count: 90, hw: 18, hd: 16, lot: 0, apart: 0, solids: [] },
];

/** Which 4 m squares of the map something already stands on. */
const SQUARE = 4;
const HALF = 900;
class Taken {
  private readonly cells = new Uint8Array((HALF * 2) ** 2);

  private at(x: number, z: number): number {
    const i = Math.floor(x / SQUARE) + HALF, j = Math.floor(z / SQUARE) + HALF;
    return i < 0 || j < 0 || i >= HALF * 2 || j >= HALF * 2 ? -1 : i * HALF * 2 + j;
  }

  /** Steps over a turned rectangle; stops when `visit` returns false. */
  private each(x: number, z: number, hw: number, hd: number, yaw: number, step: number, visit: (cell: number) => boolean): boolean {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const na = Math.max(1, Math.ceil(hw * 2 / step)), nb = Math.max(1, Math.ceil(hd * 2 / step));
    for (let i = 0; i <= na; i++) {
      for (let j = 0; j <= nb; j++) {
        const a = (i / na * 2 - 1) * hw, b = (j / nb * 2 - 1) * hd;
        if (!visit(this.at(x + c * a + s * b, z - s * a + c * b))) return false;
      }
    }
    return true;
  }

  fill(x: number, z: number, hw: number, hd: number, yaw: number) {
    this.each(x, z, hw, hd, yaw, SQUARE * 0.6, (cell) => {
      if (cell >= 0) this.cells[cell] = 1;
      return true;
    });
  }

  free(x: number, z: number, hw: number, hd: number, yaw: number): boolean {
    return this.each(x, z, hw, hd, yaw, SQUARE * 0.9, (cell) => cell >= 0 && this.cells[cell] === 0);
  }
}

/** What stands on the map: everything, or all but the houses whose backs line the main roads. */
function occupied(t: Omit<Town, 'sites'>, withBacks: boolean): Taken {
  const taken = new Taken();
  for (const road of t.roads) {
    const { walk } = PROFILES[road.cls];
    for (let s = 0; s <= road.path.length; s += 6) {
      const p = sampleAt(road.path, s);
      taken.fill(p.x, p.z, walk - 1, 3.2, facing(p.tx, p.tz));
    }
  }
  for (const node of t.nodes) taken.fill(node.x, node.z, node.radius + 6, node.radius + 6, 0);
  for (const lot of t.lots) {
    if (lot.backs && !withBacks) continue;
    const front = lot.kind === 'house' ? 8 : 0, back = lot.yard + 1.5;
    const mid = (front - back) / 2;
    taken.fill(lot.x + Math.sin(lot.yaw) * mid, lot.z + Math.cos(lot.yaw) * mid, lot.hw + 2.5, lot.hd + (front + back) / 2, lot.yaw);
  }
  for (const pad of t.pads) taken.fill(pad.x, pad.z, pad.hw + 2, pad.hd, pad.yaw);
  return taken;
}

interface Spot { readonly x: number; readonly z: number; readonly rx: number; readonly rz: number; readonly order: number }

/** Every place beside a main road something could front onto, in a shuffled order. */
function frontages(t: Omit<Town, 'sites'>): Spot[] {
  const spots: Spot[] = [];
  for (const road of t.roads) {
    if (road.cls !== 'arterial') continue;
    for (let s = 24; s < road.path.length - 24; s += 9) {
      const p = sampleAt(road.path, s);
      for (const side of [-1, 1]) {
        const rx = -p.tz * side, rz = p.tx * side;
        const { walk } = PROFILES.arterial;
        spots.push({ x: p.x + rx * walk, z: p.z + rz * walk, rx, rz, order: hash(Math.round(p.x), Math.round(p.z) + side) });
      }
    }
  }
  return spots.sort((a, b) => a.order - b.order);
}

/** Things that stand higher than a car stay out of the way of the menu's camera. */
const nearStart = (x: number, z: number) => Math.abs(x) < 75 && z > -330 && z < 70;

/** Whether a house or its back yard reaches into a site or the lot in front of it. */
function overlaps(site: Site, lot: Lot): boolean {
  const c = Math.cos(lot.yaw), s = Math.sin(lot.yaw);
  const mid = site.front / 2;
  const cx = site.x + Math.sin(site.yaw) * mid, cz = site.z + Math.cos(site.yaw) * mid;
  const back = -(lot.hd + lot.yard + 1);
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 8; j++) {
      const a = (i / 3 - 1) * (lot.hw + 1.5), b = back + (lot.hd + 1 - back) * j / 8;
      if (rectDistance(lot.x + c * a + s * b, lot.z - s * a + c * b, cx, cz, site.hw + 1, site.hd + mid, site.yaw).distance < 0) return true;
    }
  }
  return false;
}

export function withSites(t: Omit<Town, 'sites'>): Town {
  // Landmarks may take the place of houses that turn their backs to the road; fields may not.
  const firm = occupied(t, false), taken = occupied(t, true);
  const spots = frontages(t);
  const sites: Site[] = [];
  const pads: Pad[] = [];
  const parkTrees: Tree[] = [];

  for (const plan of PLANS) {
    const own: Site[] = [];
    const room = plan.kind === 'vineyard' ? taken : firm;
    const gap = plan.kind === 'vineyard' ? 7 : 1;
    // The station is the nearest that fits to where the patrol begins.
    const order = plan.kind === 'police' ? [...spots].sort((a, b) => Math.hypot(a.x, a.z + 100) - Math.hypot(b.x, b.z + 100)) : spots;
    for (const spot of order) {
      if (own.length >= plan.count) break;
      const deep = gap + plan.lot + plan.hd * 2;
      const yaw = facing(-spot.rx, -spot.rz);
      if (!room.free(spot.x + spot.rx * (deep / 2 + 0.6), spot.z + spot.rz * (deep / 2 + 0.6), plan.hw, deep / 2 - 0.5, yaw)) continue;
      const out = gap + plan.lot + plan.hd;
      const x = spot.x + spot.rx * out, z = spot.z + spot.rz * out;
      if (plan.kind !== 'vineyard' && plan.kind !== 'police' && nearStart(x, z)) continue;
      if (plan.apart && own.some((o) => Math.hypot(o.x - x, o.z - z) < plan.apart)) continue;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const site: Site = {
        kind: plan.kind, x, z, hw: plan.hw, hd: plan.hd, yaw, paved: !!plan.paved, front: gap + plan.lot,
        seed: Math.floor(spot.order * 1e6),
        solids: plan.solids.map(([a, b, hw, hd]) => ({ x: x + c * a + s * b, z: z - s * a + c * b, hw, hd, yaw })),
      };
      own.push(site);
      for (const map of [firm, taken]) {
        map.fill(x + s * (gap + plan.lot) / 2, z + c * (gap + plan.lot) / 2, plan.hw + 2, plan.hd + (gap + plan.lot) / 2, yaw);
      }
      if (plan.lot) {
        const mid = gap + plan.lot / 2;
        pads.push({ x: spot.x + spot.rx * mid, z: spot.z + spot.rz * mid, hw: plan.hw, hd: plan.lot / 2, yaw });
      }
      if (plan.kind === 'playground') {
        // A ring of shade trees round the edge.
        for (let k = 0; k < 9; k++) {
          const a = (k % 5 / 4 * 2 - 1) * (plan.hw - 2.5), b = k < 5 ? -(plan.hd - 2.5) : plan.hd - 2.5;
          parkTrees.push({ x: x + c * a + s * b, z: z - s * a + c * b, size: 7 + hash(site.seed, k) * 4, kind: 0, wood: false });
        }
      }
    }
    sites.push(...own);
  }

  /** Trees give way to whatever is built where they stood; street trees in front of a field stay. */
  const kept = t.trees.filter((tree) => !sites.some((site) => {
    if (Math.abs(site.x - tree.x) > 90 || Math.abs(site.z - tree.z) > 90) return false;
    const reach = site.kind === 'vineyard' ? 0 : site.front / 2;
    return rectDistance(tree.x, tree.z, site.x + Math.sin(site.yaw) * reach, site.z + Math.cos(site.yaw) * reach,
      site.hw + 1, site.hd + reach, site.yaw).distance < 1;
  }));
  const lots = t.lots.filter((lot) => !lot.backs || !sites.some((site) => Math.hypot(site.x - lot.x, site.z - lot.z) < 90
    && overlaps(site, lot)));
  return { ...t, lots, sites, pads: [...t.pads, ...pads], trees: [...kept, ...parkTrees] };
}
