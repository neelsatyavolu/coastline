/**
 * Where landmarks stand. Terrain flattens ground for them, plants keep clear
 * and the landmark feature builds on them, all from this one schedule.
 */
import { lerp, smoothstep } from '../core/math';
import { hash } from '../core/noise';

export type SiteKind = 'lighthouse' | 'house' | 'ranch' | 'vista' | 'chapel' | 'camp';

export interface Site {
  readonly id: number;
  readonly kind: SiteKind;
  /** Centre: distance down the road and metres right of it (negative is inland). */
  readonly s: number;
  readonly u: number;
  /** Radius of level ground around the centre. */
  readonly radius: number;
}

const SPACING = 620;
const KINDS: readonly SiteKind[] = ['house', 'vista', 'ranch', 'lighthouse', 'house', 'camp', 'vista', 'chapel'];

/** The site in a stretch of road. Seaward sites need a headland, which terrain provides. */
export function siteInCell(cell: number): Site {
  const kind = KINDS[((cell % KINDS.length) + KINDS.length) % KINDS.length]!;
  const s = cell * SPACING + 180 + hash(cell, 901) * 260;
  const seaward = kind === 'lighthouse' || kind === 'vista' || (kind === 'house' && hash(cell, 902) > 0.55);
  const radius = kind === 'ranch' ? 26 : kind === 'lighthouse' ? 17 : kind === 'vista' ? 11 : 15;
  const distance = kind === 'ranch' ? 52 + hash(cell, 903) * 30
    : kind === 'lighthouse' ? 46 + hash(cell, 903) * 14
      : kind === 'vista' ? 20
        : 28 + hash(cell, 903) * 16;
  return { id: cell, kind, s, u: seaward ? distance : -distance, radius };
}

export function sitesBetween(from: number, to: number): Site[] {
  const sites: Site[] = [];
  for (let cell = Math.floor(from / SPACING) - 1; cell <= Math.floor(to / SPACING) + 1; cell++) {
    const site = siteInCell(cell);
    if (site.s >= from && site.s < to) sites.push(site);
  }
  return sites;
}

/** 1 inside a site's level ground, falling to 0 around it. */
export function siteInfluence(s: number, u: number, spread = 1.7): { weight: number; site: Site | null } {
  const cell = Math.floor(s / SPACING);
  for (const c of [cell, cell - 1, cell + 1]) {
    const site = siteInCell(c);
    const distance = Math.hypot(s - site.s, u - site.u);
    if (distance < site.radius * spread) {
      return { weight: smoothstep(site.radius * spread, site.radius, distance), site };
    }
  }
  return { weight: 0, site: null };
}

/** How far the grassy shelf must reach at `s` so a seaward site has ground under it. */
export function requiredShelf(s: number, base: number): number {
  const cell = Math.floor(s / SPACING);
  let width = base;
  for (const c of [cell, cell - 1, cell + 1]) {
    const site = siteInCell(c);
    if (site.u <= 0) continue;
    const along = smoothstep(site.radius * 2.6, site.radius * 0.9, Math.abs(s - site.s));
    width = Math.max(width, lerp(base, site.u + site.radius * 1.15, along));
  }
  return width;
}
