/** The finishes landmark geometry can be painted with. */

/** Layers of the texture stack, in the order scripts/assets/landmarks.mjs packs them. */
export const Layer = {
  plain: 0, siding: 1, slate: 2, stone: 3, plaster: 4, corrugated: 5, timber: 6, tile: 7, gravel: 8,
} as const;

export const LAYER_COUNT = 9;

export interface Surface {
  /** Linear RGB multiplier, as a hex sRGB colour. */
  readonly colour: number;
  readonly layer: number;
  /** Metres covered by one repeat of the texture. */
  readonly tile: number;
  readonly roughness: number;
  readonly metalness: number;
  /** Light given off, as a multiple of the colour. */
  readonly glow: number;
  /** 1 to 3: each copy of a building may repaint this finish (walls, roof, accent). */
  readonly slot?: Slot;
}

export type Slot = 1 | 2 | 3;

export const painted = (surface: Surface, slot: Slot): Surface => ({ ...surface, slot });

const surface = (
  colour: number, layer: number = Layer.plain, tile = 1, roughness = 0.85, metalness = 0, glow = 0,
): Surface => ({ colour, layer, tile, roughness, metalness, glow });

const paint = (colour: number): Surface => surface(colour, Layer.plain, 1, 0.65);
const siding = (colour: number): Surface => surface(colour, Layer.siding, 2.2, 0.8);
const plaster = (colour: number): Surface => surface(colour, Layer.plaster, 2.5, 0.88);

export const S = {
  white: paint(0xe9e4d8),
  cream: paint(0xd9caa6),
  black: paint(0x151515),
  charcoal: paint(0x2b2b2e),
  red: paint(0x9c2f20),
  redDark: paint(0x5e1d15),
  green: paint(0x2f4a39),
  blue: paint(0x2d4f66),
  teal: paint(0x3f7576),
  mustard: paint(0xb98a2c),
  orange: paint(0xc4571f),
  khaki: paint(0x7d7350),
  rubber: surface(0x101012, Layer.plain, 1, 0.95),
  chrome: surface(0xc9ccd0, Layer.plain, 1, 0.22, 1),
  galvanised: surface(0x9aa0a4, Layer.plain, 1, 0.45, 0.85),
  brass: surface(0xb8923f, Layer.plain, 1, 0.35, 1),
  /** Window glass that picks up the sunset. */
  glass: surface(0x7e98a6, Layer.plain, 1, 0.06, 0.88),
  lamplit: surface(0xd98a3c, Layer.plain, 1, 0.2, 0.1, 0.95),
  curtain: surface(0x9c6a45, Layer.plaster, 0.4, 0.9, 0, 0.35),
  interior: surface(0x3a2212, Layer.plain, 1, 0.8, 0, 0.12),
  lantern: surface(0xffe2a8, Layer.plain, 1, 0.15, 0, 5),
  ember: surface(0xff6a1c, Layer.plain, 1, 0.9, 0, 2.6),
  reflectorAmber: surface(0xffa31a, Layer.plain, 1, 0.2, 0.2, 0.5),
  sidingWhite: siding(0xded8cb),
  sidingCedar: siding(0x8a5a38),
  sidingGrey: siding(0x7d847f),
  sidingBlue: siding(0x607a86),
  sidingRed: siding(0x8e3524),
  plasterWhite: plaster(0xe6dfcf),
  plasterSand: plaster(0xcbae86),
  slate: surface(0x55565c, Layer.slate, 2.4, 0.72),
  slateBrown: surface(0x5b4638, Layer.slate, 2.4, 0.82),
  tileRed: surface(0xa2492c, Layer.tile, 1.8, 0.7),
  tinRust: surface(0x93705a, Layer.corrugated, 1.6, 0.55, 0.45),
  tinGrey: surface(0x9ba1a3, Layer.corrugated, 1.6, 0.42, 0.7),
  tinRed: surface(0x8a3a2a, Layer.corrugated, 1.6, 0.5, 0.35),
  stone: surface(0xa49483, Layer.stone, 2.1, 0.92),
  stoneDark: surface(0x756a5c, Layer.stone, 1.6, 0.94),
  stonePale: surface(0xc2b49b, Layer.stone, 2.6, 0.9),
  concrete: surface(0xaaa294, Layer.plaster, 3, 0.9),
  timber: surface(0x7a6148, Layer.timber, 1.4, 0.9),
  timberGrey: surface(0x8a8072, Layer.timber, 1.4, 0.93),
  timberDark: surface(0x453224, Layer.timber, 1.4, 0.88),
  deck: surface(0x93704d, Layer.siding, 2.6, 0.82),
  gravel: surface(0xa89678, Layer.gravel, 2.2, 0.97),
  dirt: surface(0x7d6446, Layer.gravel, 3.4, 0.98),
  hay: surface(0x9a8350, Layer.gravel, 0.5, 0.97),
  water: surface(0x1d3236, Layer.plain, 1, 0.04, 0.7),
  rock: surface(0x8d8170, Layer.gravel, 1.7, 0.95),
  tentOrange: surface(0xb9521f, Layer.plaster, 0.5, 0.78),
  tentBlue: surface(0x2c4d6c, Layer.plaster, 0.5, 0.78),
  tentOchre: surface(0xa57e2e, Layer.plaster, 0.5, 0.8),
  leaf: surface(0x4c6a2e, Layer.gravel, 0.35, 0.9),
  bloom: surface(0xd8506a, Layer.gravel, 0.25, 0.8),
} as const;
