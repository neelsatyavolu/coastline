import { describe, expect, it } from 'vitest';
import { signsBetween, type Sign } from '../src/world/landmarks/roadside/schedule';
import { bendsBetween } from '../src/world/bends';
import { onBridge } from '../src/world/bridges';
import { roadCurvature } from '../src/world/road';
import { tunnelCover } from '../src/world/tunnels';

const LENGTH = 200_000;
const bends = bendsBetween(0, LENGTH);

/** All the road's signs over the first 200 km, read in chunk-sized pieces as the game does. */
const signs: Sign[] = [];
for (let s = 0; s < LENGTH; s += 1000) signs.push(...signsBetween(s, s + 1000));
const chevronAt = signs.filter((sign) => sign.face.kind === 'chevron').map((sign) => sign.s);

/** Local peaks of curvature tighter than `radius`, a metre apart. */
function apexes(radius: number): number[] {
  const out: number[] = [];
  let before = 0;
  let here = Math.abs(roadCurvature(0));
  for (let s = 1; s < LENGTH; s++) {
    const after = Math.abs(roadCurvature(s + 1));
    if (here > 1 / radius && here >= before && here > after) out.push(s);
    before = here;
    here = after;
  }
  return out;
}

describe('signs round the sharp bends', () => {
  it('stand a chevron near every apex tighter than 80 m', () => {
    const tight = apexes(80).filter((s) => !onBridge(s) && tunnelCover(s) === 0);
    expect(tight.length).toBeGreaterThan(150);
    const bare = tight.filter((apex) => !chevronAt.some((s) => Math.abs(s - apex) < 27));
    expect(bare).toEqual([]);
  }, 120_000);

  it('put no speed limit between the warning and the end of a section', () => {
    const clashing = bends.filter((bend) => signs.some((sign) =>
      sign.face.kind === 'limit' && sign.s > bend.start - 75 && sign.s < bend.end));
    expect(clashing.map((b) => b.start)).toEqual([]);
  });

  it('put no ordinary curve warning inside a section or between its own signs', () => {
    const ordinary = new Set(['curveLeft', 'curveRight', 'reverseLeft', 'reverseRight']);
    const inside = bends.filter((bend) => signs.some((sign) =>
      sign.face.kind === 'warning' && ordinary.has(sign.face.warning) && !sign.urgent
      && sign.s > bend.start - 260 && sign.s < bend.end + 20));
    expect(inside.map((b) => b.start)).toEqual([]);
  });
});
