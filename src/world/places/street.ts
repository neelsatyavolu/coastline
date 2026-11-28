/**
 * The main street of a small coast town: a row of shops and houses facing the
 * road, built facing +Z with +X along the road and the frontage on z = 0.
 */
import { randomStream } from '../../core/noise';
import type { Kit } from '../landmarks/kit';
import { door, gableRoof, windowPane } from '../landmarks/models/parts';
import { Layer, S, type Surface } from '../landmarks/surfaces';

const WALLS: readonly Surface[] = [
  S.sidingWhite, S.sidingBlue, S.sidingGrey, S.plasterWhite, S.plasterSand, S.sidingCedar, S.sidingRed,
];
const AWNINGS: readonly Surface[] = [S.green, S.red, S.blue, S.teal, S.mustard, S.charcoal];
const ROOFS: readonly Surface[] = [S.slate, S.slateBrown, S.tinGrey, S.tileRed];
/** Shop glass: dark and glossy by day, with the warm room behind it showing after dark. */
const SHOPLIGHT: Surface = { colour: 0x6f6553, layer: Layer.plain, tile: 1, roughness: 0.08, metalness: 0.55, glow: 0.45 };
const SIGNBOARD: Surface = { ...S.cream, roughness: 0.6 };

export interface Frontage {
  readonly width: number;
  readonly depth: number;
  readonly storeys: 1 | 2;
  /** A square false front, or a gable to the street. */
  readonly roof: 'false' | 'gable';
  readonly seed: number;
}

/** Lays out frontages along `length` metres of street. */
export function frontages(length: number, seed: number): Array<{ at: number; front: Frontage }> {
  const random = randomStream(seed * 977 + 5);
  const out: Array<{ at: number; front: Frontage }> = [];
  for (let x = 2; x < length - 6;) {
    const width = 7 + random() * 6;
    if (x + width > length) break;
    out.push({
      at: x + width / 2,
      front: {
        width, depth: 9 + random() * 4, storeys: random() < 0.6 ? 2 : 1,
        roof: random() < 0.55 ? 'false' : 'gable', seed: Math.floor(random() * 1e6),
      },
    });
    // Alleys now and then, otherwise the buildings stand shoulder to shoulder.
    x += width + (random() < 0.3 ? 4 + random() * 4 : 0.4);
  }
  return out;
}

function shopfront(kit: Kit, width: number, awning: Surface, pick: () => number): void {
  const glass = width - 2.6;
  kit.block(SHOPLIGHT, [glass, 2.1, 0.05], [-0.7, 1.5, 0.03]);
  kit.box(S.timberDark, [glass + 0.2, 0.45, 0.12], [-0.7, 0, 0.06]);
  kit.fine(() => {
    for (let i = 0; i <= 3; i++) kit.block(S.timberDark, [0.08, 2.2, 0.1], [-0.7 - glass / 2 + (glass * i) / 3, 1.5, 0.08]);
    kit.box(S.interior, [glass * 0.8, 0.9, 0.4], [-0.7, 0, -0.5]);
  });
  door(kit, [width / 2 - 1.05, 0, 0], pick() < 0.5 ? S.green : S.timberDark, 1.0, 2.3);
  // A sloping canvas awning on brackets.
  kit.block(awning, [width - 0.4, 0.06, 1.7], [0, 3.05, 0.85], [0.26, 0, 0]);
  kit.block(awning, [width - 0.4, 0.32, 0.03], [0, 2.7, 1.68]);
  kit.block(SIGNBOARD, [width * 0.62, 0.62, 0.08], [0, 3.75, 0.06]);
  kit.fine(() => kit.block(awning, [width * 0.5, 0.3, 0.02], [0, 3.75, 0.11]));
}

/** One building; `pick` draws its variety. */
export function building(kit: Kit, front: Frontage): void {
  const random = randomStream(front.seed);
  const pick = (): number => random();
  const wall = WALLS[Math.floor(pick() * WALLS.length)]!;
  const awning = AWNINGS[Math.floor(pick() * AWNINGS.length)]!;
  const { width, depth, storeys } = front;
  const eaves = storeys === 2 ? 6.6 : 4.4;
  // A plinth reaches below the levelled ground so the building never floats.
  kit.box(S.stoneDark, [width, 0.7, depth], [0, -0.6, -depth / 2]);
  kit.box(wall, [width, eaves, depth], [0, 0, -depth / 2]);
  shopfront(kit, width, awning, pick);
  if (storeys === 2) {
    const count = Math.max(2, Math.floor(width / 2.6));
    for (let i = 0; i < count; i++) {
      const x = -width / 2 + (width * (i + 0.5)) / count;
      windowPane(kit, [x, 4.6, 0], 1.05, 1.4, { lit: pick() < 0.45, columns: 1, rows: 2 });
    }
  }
  if (front.roof === 'false') {
    // A square parapet hides a shallow roof; the cornice catches the light.
    kit.box(wall, [width, 1.3, 0.3], [0, eaves, -0.15]);
    kit.box(S.white, [width + 0.3, 0.22, 0.5], [0, eaves + 1.3, -0.1]);
    kit.box(S.tinGrey, [width - 0.2, 0.3, depth - 0.6], [0, eaves - 0.1, -depth / 2 - 0.2]);
  } else {
    kit.group({ at: [0, 0, -depth / 2], turn: [0, Math.PI / 2, 0] }, () => {
      gableRoof(kit, ROOFS[Math.floor(pick() * ROOFS.length)]!, wall, depth, width, eaves, width * 0.32, 0.4);
    });
  }
  kit.fine(() => {
    if (pick() < 0.5) kit.box(S.galvanised, [0.6, 1.1, 0.6], [width / 2 - 0.5, eaves, -depth + 1.2]);
  });
}
