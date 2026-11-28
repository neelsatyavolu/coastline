import { describe, expect, it } from 'vitest';
import { modelFor } from '../src/world/landmarks/placement';
import { PLACE_VARIANTS, placeVariant } from '../src/world/landmarks/roadside/schedule';
import { arrangementFor, tintFor } from '../src/world/landmarks/variety';
import { siteInCell } from '../src/world/sites';

const sites = Array.from({ length: 96 }, (_, cell) => siteInCell(cell));

describe('landmark variety', () => {
  it('repaints a landmark the next time its kind comes round', () => {
    for (const kind of ['lighthouse', 'ranch', 'chapel'] as const) {
      const painted = sites.filter((s) => s.kind === kind).map((s) => tintFor(s, modelFor(s)).join());
      painted.slice(1).forEach((tint, i) => expect(tint).not.toBe(painted[i]));
    }
  });

  it('changes who is at each overlook from one to the next', () => {
    const seen = sites.filter((s) => s.kind === 'vista').map((s) => arrangementFor(s, 'vista', 3));
    seen.slice(1).forEach((arrangement, i) => expect(arrangement).not.toBe(seen[i]));
  });

  it('always picks an arrangement and a sign name that exist, even behind the start', () => {
    for (let cell = -24; cell < 96; cell++) {
      const site = siteInCell(cell);
      const arrangement = arrangementFor(site, modelFor(site), 2);
      expect([0, 1]).toContain(arrangement);
      if (site.kind === 'house') continue;
      const name = placeVariant(site, site.kind);
      expect(name).toBeGreaterThanOrEqual(0);
      expect(name).toBeLessThan(PLACE_VARIANTS[site.kind]);
    }
  });
});
