import { describe, expect, it } from 'vitest';
import { createRateClock } from '../src/core/rateClock';
import { MAP_AHEAD, MAP_BEHIND, MAP_RATE, stripLayout, type MapMarker } from '../src/ui/minimap';
import { halfWidth, openLanes } from '../src/world/lanes';

const WIDTH = 80;
const HEIGHT = 330;

/** The first distance with `lanes` full lanes each way. */
function stretch(lanes: 1 | 2 | 3): number {
  for (let s = 200; s < 200_000; s += 50) if (openLanes(s) === lanes) return s;
  throw new Error(`No stretch with ${lanes} lanes.`);
}

const player = { s: 1000, u: 1.9, forward: true };
const car = (s: number, u: number, extra: Partial<MapMarker> = {}): MapMarker => ({ s, u, kind: 'traffic', dir: 1, ...extra });
const marks = (markers: readonly MapMarker[], from = player) => stripLayout(from, markers, WIDTH, HEIGHT).marks;

describe('the road strip', () => {
  it('runs from the player to 600 m ahead, bottom to top', () => {
    expect(MAP_AHEAD).toBe(600);
    const layout = stripLayout(player, [car(1600, 1.9), car(1300, 1.9), car(1000, 1.9)], WIDTH, HEIGHT);
    const [far, middle, level] = layout.marks;
    expect(far!.y).toBeCloseTo(0, 6);
    expect(level!.y).toBeCloseTo(layout.player.y, 6);
    expect(middle!.y).toBeCloseTo((far!.y + level!.y) / 2, 6);
    expect(layout.player.y).toBeGreaterThan(HEIGHT * 0.85);
    expect(layout.player.y).toBeLessThan(HEIGHT);
  });

  it('keeps a little of the road behind, for whatever is chasing', () => {
    const seen = marks([car(1000 - MAP_BEHIND + 1, 1.9), car(1000 - MAP_BEHIND - 1, 1.9), car(1000 + MAP_AHEAD + 1, 1.9)]);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.y).toBeLessThanOrEqual(HEIGHT);
  });

  it('puts the sea side on the right', () => {
    const layout = stripLayout(player, [car(1100, -1.9, { dir: -1 }), car(1100, 1.9)], WIDTH, HEIGHT);
    const [land, sea] = [...layout.marks].sort((a, b) => a.x - b.x);
    expect(land!.oncoming).toBe(true);
    expect(sea!.oncoming).toBe(false);
    expect(land!.x).toBeLessThan(WIDTH / 2);
    expect(sea!.x).toBeGreaterThan(WIDTH / 2);
    expect(layout.player.x).toBeCloseTo(sea!.x, 6);
  });

  it('turns round with a car driving back up the road', () => {
    const back = { s: 1000, u: -1.9, forward: false };
    const seen = marks([car(800, -1.9, { dir: -1 }), car(1200, -1.9, { dir: -1 })], back);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.x).toBeGreaterThan(WIDTH / 2);
    expect(seen[0]!.oncoming).toBe(false);
    expect(seen[0]!.y).toBeLessThan(HEIGHT / 2 + 60);
  });

  it('needs no markers, and draws police over the traffic', () => {
    expect(stripLayout(player, undefined, WIDTH, HEIGHT).marks).toEqual([]);
    const seen = marks([{ s: 1100, u: 1.9, kind: 'police' }, car(1100, 1.9)]);
    expect(seen.map((m) => m.kind)).toEqual(['traffic', 'police']);
    expect(seen[1]!.oncoming).toBe(false);
  });

  it('leaves out a marker with a broken position', () => {
    expect(marks([car(NaN, 1.9), car(1100, NaN)])).toEqual([]);
  });

  it('widens and divides the road with its lanes', () => {
    for (const lanes of [1, 2, 3] as const) {
      const s = stretch(lanes);
      const { rows } = stripLayout({ s, u: 1.9, forward: true }, [], WIDTH, HEIGHT);
      const here = rows.reduce((best, row) => (Math.abs(row.ahead) < Math.abs(best.ahead) ? row : best));
      // A divider each side for every lane past the first.
      expect(here.dividers).toHaveLength((lanes - 1) * 2);
      expect((here.right - here.left) / halfWidth(s + here.ahead)).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.left).toBeGreaterThan(0);
        expect(row.right).toBeLessThan(WIDTH);
        expect(row.edges[0]).toBeGreaterThan(row.left);
        expect(row.edges[1]).toBeLessThan(row.right);
      }
    }
    const width = (lanes: 1 | 3): number => {
      const { rows } = stripLayout({ s: stretch(lanes), u: 1.9, forward: true }, [], WIDTH, HEIGHT);
      const row = rows.find((r) => r.ahead >= 0)!;
      return row.right - row.left;
    };
    expect(width(3)).toBeGreaterThan(width(1) * 1.8);
  });

  it('samples the whole strip finely enough to show a taper', () => {
    const { rows } = stripLayout(player, [], WIDTH, HEIGHT);
    expect(rows[0]!.ahead).toBe(-MAP_BEHIND);
    expect(rows[rows.length - 1]!.ahead).toBe(MAP_AHEAD);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.ahead - rows[i - 1]!.ahead).toBeLessThanOrEqual(12);
  });
});

describe('the redraw rate', () => {
  it('draws thirty times a second, and at once the first time', () => {
    expect(MAP_RATE).toBe(30);
    const clock = createRateClock(MAP_RATE);
    expect(clock.due(0)).toBe(true);
    let n = 0;
    for (let i = 0; i < 1200; i++) if (clock.due(1 / 120)) n++;
    expect(n / 10).toBeCloseTo(30, -0.5);
  });
});
