/** Paints every sign face the road needs onto one canvas. Place names are invented. */
import * as THREE from 'three';
import { BRIDGE_NAMES, type Face, type PlaceName, type Warning } from './schedule';

const SIZE = 2048;
const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const YELLOW = '#f2b705';
const BLACK = '#111111';
const WHITE = '#f2f0e8';
const GREEN = '#0d5c43';
const BROWN = '#5a3a1e';

export interface Cell {
  /** Offset and size in texture coordinates. */
  readonly rect: readonly [number, number, number, number];
  /** Size of the real sign in metres. */
  readonly width: number;
  readonly height: number;
}

type Paint = (c: CanvasRenderingContext2D, w: number, h: number) => void;

function plate(c: CanvasRenderingContext2D, w: number, h: number, fill: string, edge: string): void {
  c.fillStyle = fill;
  c.beginPath();
  c.roundRect(2, 2, w - 4, h - 4, 16);
  c.fill();
  c.strokeStyle = edge;
  c.lineWidth = 6;
  c.beginPath();
  c.roundRect(11, 11, w - 22, h - 22, 10);
  c.stroke();
}

function words(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, width: number, fill: string): void {
  c.fillStyle = fill;
  c.font = `600 ${size}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y, width);
}

const arrow = (c: CanvasRenderingContext2D, points: ReadonlyArray<readonly [number, number]>, head: number): void => {
  c.strokeStyle = c.fillStyle = BLACK;
  c.lineWidth = 21;
  c.lineJoin = 'round';
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
  const [x, y] = points[points.length - 1]!;
  const [px, py] = points[points.length - 2]!;
  const a = Math.atan2(y - py, x - px);
  c.beginPath();
  c.moveTo(x + Math.cos(a) * head, y + Math.sin(a) * head);
  for (const side of [2.35, -2.35]) c.lineTo(x + Math.cos(a + side) * head * 0.82, y + Math.sin(a + side) * head * 0.82);
  c.fill();
};

function symbol(c: CanvasRenderingContext2D, warning: Warning): void {
  if (warning === 'curveRight' || warning === 'curveLeft') {
    const m = warning === 'curveRight' ? 1 : -1;
    const x = (v: number): number => 128 + m * v;
    arrow(c, [[x(-24), 188], [x(-24), 142], [x(-17), 118], [x(0), 102], [x(30), 82]], 32);
  } else if (warning === 'reverseRight' || warning === 'reverseLeft') {
    const m = warning === 'reverseRight' ? 1 : -1;
    const x = (v: number): number => 128 + m * v;
    arrow(c, [[x(-20), 194], [x(-20), 164], [x(24), 126], [x(24), 108], [x(-6), 82], [x(-6), 68]], 27);
  } else if (warning === 'windingRight' || warning === 'windingLeft') {
    // A winding road of three turns, as on a W1-5 sign, first turning the way the road does.
    const m = warning === 'windingRight' ? 1 : -1;
    const x = (v: number): number => 128 + m * v;
    arrow(c, [[x(-20), 196], [x(-20), 178], [x(24), 152], [x(24), 134], [x(-24), 110], [x(-24), 92], [x(12), 74], [x(12), 64]], 26);
  } else if (warning === 'deer') {
    c.fillStyle = BLACK;
    c.beginPath();
    // A leaping deer in silhouette.
    const body: ReadonlyArray<readonly [number, number]> = [
      [64, 168], [86, 140], [80, 118], [96, 106], [140, 110], [158, 78], [150, 60], [162, 66], [166, 52], [171, 68],
      [186, 76], [194, 90], [178, 92], [170, 98], [166, 122], [150, 138], [170, 150], [188, 172], [178, 176], [158, 156],
      [136, 142], [108, 142], [96, 154], [90, 184], [82, 182], [84, 156], [70, 174],
    ];
    body.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.fill();
  } else {
    c.fillStyle = BLACK;
    c.beginPath();
    c.moveTo(58, 182);
    for (const [x, y] of [[62, 70], [88, 66], [104, 108], [100, 140], [130, 160], [132, 182]] as const) c.lineTo(x, y);
    c.fill();
    for (const [x, y, r] of [[132, 94, 13], [158, 122, 17], [146, 148, 9], [180, 164, 15], [120, 122, 7]] as const) {
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  }
}

const diamond = (warning: Warning): Paint => (c) => {
  c.save();
  c.translate(128, 128);
  c.rotate(Math.PI / 4);
  c.translate(-89, -89);
  plate(c, 178, 178, YELLOW, BLACK);
  c.restore();
  symbol(c, warning);
};

/** Names, the line under them and the plate colour; one name per variant. */
const PLACES: Record<PlaceName, readonly [readonly string[], string, string]> = {
  vistaAhead: [['Vista point'], '750 feet', BROWN],
  vista: [['Cormorant', 'Pelican Cove', 'Sea Lion', 'Tern Rocks'], 'Overlook', BROWN],
  lighthouse: [['Gannet Point', 'Point Sorrel', 'Widow Rock'], 'Light station', BROWN],
  ranch: [['Marrow Creek', 'Bar L', 'Windmill Flat'], 'Ranch', GREEN],
  chapel: [['Star of the Sea', 'Saint Brendan', 'Mariners Rest'], 'Chapel', BROWN],
  camp: [['Driftwood', 'Kelp Hollow', 'Cypress Flat'], 'Campground', BROWN],
};

export function faceKey(face: Face): string {
  switch (face.kind) {
    case 'limit': return `limit${face.mph}`;
    case 'advisory': return `advisory${face.mph}`;
    case 'distance': return `distance${face.feet}`;
    case 'warning': return face.warning;
    case 'chevron': return face.right ? 'chevronRight' : 'chevronLeft';
    case 'place': return `place-${face.place}-${face.variant}`;
    case 'bridge': return `bridge${face.name}`;
    case 'mile': return 'milePlate';
  }
}

interface Entry {
  readonly key: string;
  readonly px: readonly [number, number];
  readonly metres: readonly [number, number];
  readonly paint: Paint;
}

/** Guide signs are laid out on a 512 by 224 board and printed at three quarters. */
const GUIDE_CELL: [number, number] = [384, 168];
const guide = (paint: Paint): Paint => (c) => {
  c.scale(0.75, 0.75);
  paint(c, 512, 224);
};

function entries(): Entry[] {
  const list: Entry[] = [];
  const add = (key: string, px: [number, number], metres: [number, number], paint: Paint): void => {
    list.push({ key, px, metres, paint });
  };
  for (const [key, [names, bottom, colour]] of Object.entries(PLACES)) {
    names.forEach((top, variant) => add(`place-${key}-${variant}`, GUIDE_CELL, [2.3, 1.0], guide((c, w, h) => {
      plate(c, w, h, colour, WHITE);
      words(c, top, w / 2, 80, 86, w - 52, WHITE);
      words(c, bottom, w / 2, 160, 62, w - 52, WHITE);
    })));
  }
  BRIDGE_NAMES.forEach((name, i) => add(`bridge${i}`, GUIDE_CELL, [2.3, 1.0], guide((c, w, h) => {
    plate(c, w, h, GREEN, WHITE);
    words(c, `${name} Creek`, w / 2, 82, 84, w - 52, WHITE);
    words(c, 'Bridge', w / 2, 160, 62, w - 52, WHITE);
  })));
  for (const warning of ['curveLeft', 'curveRight', 'reverseLeft', 'reverseRight', 'windingLeft', 'windingRight', 'deer', 'rocks'] as const) {
    add(warning, [256, 256], [1.2, 1.2], diamond(warning));
  }
  for (let mph = 35; mph <= 55; mph += 5) {
    add(`limit${mph}`, [224, 288], [0.75, 0.96], (c, w, h) => {
      plate(c, w, h, WHITE, BLACK);
      words(c, 'SPEED', w / 2, 52, 56, w - 40, BLACK);
      words(c, 'LIMIT', w / 2, 102, 56, w - 40, BLACK);
      words(c, String(mph), w / 2, 200, 150, w - 40, BLACK);
    });
  }
  for (let mph = 20; mph <= 45; mph += 5) {
    add(`advisory${mph}`, [192, 192], [0.62, 0.62], (c, w, h) => {
      plate(c, w, h, YELLOW, BLACK);
      words(c, String(mph), w / 2, 74, 108, w - 40, BLACK);
      words(c, 'MPH', w / 2, 144, 50, w - 40, BLACK);
    });
  }
  add('distance800', [256, 128], [0.9, 0.45], (c, w, h) => {
    plate(c, w, h, YELLOW, BLACK);
    words(c, '800 FT', w / 2, h / 2 + 4, 84, w - 40, BLACK);
  });
  for (const right of [true, false]) {
    add(right ? 'chevronRight' : 'chevronLeft', [192, 256], [0.6, 0.8], (c, w, h) => {
      plate(c, w, h, YELLOW, BLACK);
      c.fillStyle = BLACK;
      c.beginPath();
      const x = (v: number): number => (right ? v : w - v);
      for (const [px, py] of [[44, 28], [102, 28], [166, 128], [102, 228], [44, 228], [108, 128]] as const) c.lineTo(x(px), py);
      c.fill();
    });
  }
  add('milePlate', [128, 288], [0.36, 0.8], (c, w, h) => {
    plate(c, w, h, GREEN, WHITE);
    words(c, 'MILE', w / 2, 52, 48, w - 30, WHITE);
  });
  for (const digit of '0123456789.') {
    add(`digit${digit}`, [64, 96], [0.13, 0.2], (c, w, h) => {
      c.fillStyle = GREEN;
      c.fillRect(0, 0, w, h);
      words(c, digit, w / 2, h / 2 + 4, 92, w - 4, WHITE);
    });
  }
  return list;
}

export interface SignAtlas {
  readonly texture: THREE.Texture;
  cell(key: string): Cell;
}

export async function paintSignAtlas(anisotropy: number): Promise<SignAtlas> {
  try {
    await document.fonts.load(`600 80px ${FONT}`);
  } catch (error) {
    console.warn('The sign lettering did not load; using the fallback face.', error);
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d');
  if (!c) throw new Error("Couldn't paint the road signs: no 2D canvas.");
  const cells = new Map<string, Cell>();
  // Shelf packing, with a gutter so mipmaps don't bleed.
  const gap = 8;
  let x = gap;
  let y = gap;
  let row = 0;
  for (const entry of entries()) {
    const [w, h] = entry.px;
    if (x + w + gap > SIZE) {
      x = gap;
      y += row + gap;
      row = 0;
    }
    if (y + h + gap > SIZE) throw new Error('The sign atlas is full; enlarge it in signAtlas.ts.');
    c.save();
    c.translate(x, y);
    entry.paint(c, w, h);
    c.restore();
    cells.set(entry.key, { rect: [x / SIZE, 1 - (y + h) / SIZE, w / SIZE, h / SIZE], width: entry.metres[0], height: entry.metres[1] });
    x += w + gap;
    row = Math.max(row, h);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return {
    texture,
    cell(key) {
      const found = cells.get(key);
      if (!found) throw new Error(`No sign face called "${key}".`);
      return found;
    },
  };
}
