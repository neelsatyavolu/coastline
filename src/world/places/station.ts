/**
 * A small petrol station: canopy over two pump islands, a shop, a price sign
 * and the usual clutter. Built facing +Z (the road), +X along the road, with
 * the forecourt's road edge on z = 0.
 */
import type { Kit } from '../landmarks/kit';
import { car, person } from '../landmarks/models/life';
import { Layer, S, type Surface } from '../landmarks/surfaces';

const finish = (colour: number, layer: number = Layer.plain, roughness = 0.6, glow = 0, metalness = 0): Surface =>
  ({ colour, layer, tile: 1.5, roughness, metalness, glow });

const BRAND = finish(0x1f6f78, Layer.plain, 0.45);
const BRAND_LIGHT = finish(0x2c9aa6, Layer.plain, 0.4, 0.55);
const FASCIA = finish(0xeeebe4, Layer.plain, 0.5);
const SOFFIT = finish(0xd9d7d0, Layer.plain, 0.7);
const PANEL_LIGHT = finish(0xfff6e4, Layer.plain, 0.3, 3.2);
const SCREEN = finish(0x9fd3c2, Layer.plain, 0.2, 1.4);
const DIGITS = finish(0xffb347, Layer.plain, 0.3, 2.6);
const SHOP_GLOW = finish(0xf3e6c8, Layer.plain, 0.15, 1.1);
const ASPHALT = finish(0x34363a, Layer.gravel, 0.95);
const PAINT = finish(0xe8e4d8, Layer.plain, 0.7);

export const STATION_DEPTH = 30;

function pump(kit: Kit, x: number, z: number): void {
  kit.box(S.galvanised, [0.72, 0.18, 0.5], [x, 0.2, z]);
  kit.box(FASCIA, [0.66, 1.55, 0.44], [x, 0.38, z]);
  kit.box(BRAND, [0.68, 0.32, 0.46], [x, 1.93, z]);
  for (const side of [-1, 1]) {
    kit.block(SCREEN, [0.34, 0.24, 0.02], [x, 1.45, z + side * 0.23]);
    kit.fine(() => {
      kit.block(S.black, [0.12, 0.3, 0.08], [x + 0.22, 1.0, z + side * 0.25]);
      kit.bar(S.black, [x + 0.22, 1.0, z + side * 0.27], [x + 0.32, 0.4, z + side * 0.4], 0.018, 4);
    });
  }
}

function island(kit: Kit, x: number, z: number): void {
  kit.box(S.concrete, [7.4, 0.22, 1.3], [x, 0, z]);
  kit.box(S.mustard, [0.45, 0.9, 0.45], [x - 3.4, 0.2, z]);
  kit.box(S.mustard, [0.45, 0.9, 0.45], [x + 3.4, 0.2, z]);
  pump(kit, x - 1.5, z);
  pump(kit, x + 1.5, z);
  kit.fine(() => kit.box(S.charcoal, [0.45, 0.8, 0.45], [x, 0.2, z]));
}

function canopy(kit: Kit): void {
  const width = 22;
  const depth = 11;
  const z = -9;
  const height = 5.3;
  for (const x of [-6.5, 6.5]) for (const dz of [-2.5, 2.5]) kit.box(FASCIA, [0.42, height, 0.42], [x, 0, z + dz]);
  kit.box(SOFFIT, [width, 0.3, depth], [0, height, z]);
  // A deep fascia with the brand band, lit from inside after dark.
  kit.box(FASCIA, [width + 0.3, 0.95, depth + 0.3], [0, height + 0.3, z]);
  for (const side of [-1, 1]) {
    kit.block(BRAND_LIGHT, [width + 0.32, 0.26, 0.04], [0, height + 0.62, z + side * (depth / 2 + 0.16)]);
    kit.block(BRAND_LIGHT, [0.04, 0.26, depth + 0.32], [side * (width / 2 + 0.16), height + 0.62, z]);
  }
  for (let x = -8.5; x <= 8.5; x += 3.4) {
    for (const dz of [-3.2, 0, 3.2]) kit.block(PANEL_LIGHT, [1.1, 0.04, 1.1], [x, height - 0.02, z + dz]);
  }
  island(kit, 0, z - 2.5);
  island(kit, 0, z + 2.5);
}

function shop(kit: Kit): void {
  const z = -24.5;
  kit.box(S.plasterWhite, [16, 3.9, 7], [3, -0.4, z]);
  kit.box(FASCIA, [16.4, 0.9, 7.4], [3, 3.5, z]);
  kit.block(BRAND, [16.42, 0.42, 7.42], [3, 3.95, z]);
  // The glass front, lit within.
  kit.block(SHOP_GLOW, [11.5, 2.4, 0.05], [1, 1.35, z + 3.52]);
  kit.block(S.glass, [2.2, 2.4, 0.06], [8.6, 1.35, z + 3.53]);
  kit.fine(() => {
    for (let x = -4.6; x <= 7.6; x += 2.05) kit.block(S.charcoal, [0.08, 2.5, 0.1], [x, 1.35, z + 3.56]);
    kit.block(S.charcoal, [12.8, 0.1, 0.1], [2, 2.6, z + 3.56]);
    // Shelves and a counter seen through the glass.
    for (let x = -3.5; x <= 5.5; x += 3) kit.box(S.interior, [2.2, 1.5, 0.5], [x, 0, z + 1.6]);
    kit.box(S.cream, [3, 0.12, 1.4], [3, 2.6, z + 1]);
    // Ice chest, bins and a rack of propane by the door.
    kit.box(S.white, [1.6, 0.95, 0.8], [-6.2, 0, z + 4.2]);
    kit.box(S.blue, [1.5, 0.12, 0.75], [-6.2, 0.95, z + 4.2]);
    kit.box(S.green, [0.6, 0.9, 0.6], [10.3, 0, z + 4.2]);
    kit.box(S.galvanised, [1.4, 1.4, 0.6], [-8.6, 0, z + 4.1]);
  });
}

function priceSign(kit: Kit, x: number, z: number): void {
  kit.box(S.galvanised, [0.4, 4.2, 0.4], [x, 0, z]);
  kit.box(BRAND, [2.1, 3.4, 0.4], [x, 4.0, z]);
  kit.box(FASCIA, [2.1, 0.7, 0.42], [x, 6.8, z]);
  for (let row = 0; row < 3; row++) {
    for (const side of [-1, 1]) {
      kit.block(S.black, [1.7, 0.62, 0.02], [x, 4.55 + row * 0.92, z + side * 0.21]);
      kit.fine(() => {
        for (let d = 0; d < 4; d++) {
          kit.block(DIGITS, [0.26, 0.42, 0.02], [x - 0.48 + d * 0.32, 4.55 + row * 0.92, z + side * 0.225]);
        }
      });
    }
  }
}

/** The forecourt itself: asphalt between the road and the shop, with bay lines. */
function forecourt(kit: Kit): void {
  kit.box(ASPHALT, [44, 0.3, STATION_DEPTH - 1], [0, -0.3, -(STATION_DEPTH - 1) / 2 + 0.2]);
  kit.box(S.concrete, [26, 0.04, 14], [0, 0, -9]);
  kit.fine(() => {
    for (let x = -3; x <= 9; x += 2.8) kit.box(PAINT, [0.12, 0.02, 4.6], [x, 0.02, -19]);
  });
}

/** The whole station; `seed` picks the cars and customers. */
export function station(kit: Kit, seed: number): void {
  forecourt(kit);
  canopy(kit);
  shop(kit);
  priceSign(kit, -18.5, -1.8);
  const colours = [S.red, S.white, S.blue, S.charcoal, S.teal, S.cream];
  car(kit, [-1.2, 0, -9 - 4.6], Math.PI / 2, 'wagon', colours[seed % colours.length]!);
  car(kit, [2.6, 0, -9 + 4.6], -Math.PI / 2, seed % 2 ? 'pickup' : 'wagon', colours[(seed + 2) % colours.length]!);
  car(kit, [5.6, 0, -19], 0, 'wagon', colours[(seed + 4) % colours.length]!);
  person(kit, [-1.2, 0, -9 - 3.4], Math.PI, seed);
  person(kit, [-4.4, 0, -20.6], 0.4, seed + 3);
}
