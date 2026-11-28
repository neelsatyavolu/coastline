/** Layout of the foliage atlas written by scripts/assets/pack-foliage.mjs. */
export const ATLAS_COLUMNS = 8;
export const ATLAS_ROWS = 3;
export const ATLAS_CELL = 512;

/** Cell numbers, row by row, in the packer's order. */
export const FOLIAGE_CELLS = {
  grassA: 0, grassB: 1, grassDry: 2, seedHeads: 3, brush: 4, sage: 5, toyon: 6, fern: 7,
  iceplant: 8, poppy: 9, lupine: 10, goldfield: 11, daisy: 12, ursinia: 13, iceBloom: 14, periwinkle: 15,
  shrubLow: 16, pineClump: 17, firSpray: 18, oakClump: 19, oakSide: 20, cypressClump: 21, eucaClump: 22,
  deadTwig: 23,
} as const;

/** Flowers and succulents (this run of cells) keep their own colour, untouched by the sun-cured tint. */
export const FLOWER_CELLS = { first: FOLIAGE_CELLS.iceplant, last: FOLIAGE_CELLS.periwinkle } as const;
