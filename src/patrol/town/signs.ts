/** The shop signs: one texture of 32 boards, shared by the malls, the roadside signs and the landmarks. */
import * as THREE from 'three';

const COLUMNS = 4;
const ROWS = 8;
const W = 512;
const H = 128;
const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';

/** Name, board colour, lettering colour. */
const BOARDS = [
  ['VALLEY MARKET', '#1f5c36', '#f6f2df'], ['PACIFIC BANK', '#0f4c66', '#ffffff'], ['SUNRISE DONUTS', '#b3336b', '#fff2d8'], ['CORNER PHARMACY', '#0e6a5c', '#ffffff'],
  ['TRUE HARDWARE', '#9c4a1c', '#fff3d6'], ['NAILS & SPA', '#5b3a63', '#f7e6f2'], ['TONY\u2019S PIZZA', '#a8231d', '#fff0cf'], ['EVERGREEN CLEANERS', '#2b5f3a', '#ffffff'],
  ['TAQUERIA EL SOL', '#d17a14', '#2a1206'], ['CITY AUTO PARTS', '#23272b', '#ffc43a'], ['BOOK NOOK', '#38506b', '#f5ecd8'], ['PHO 88', '#7c1f1f', '#ffd84f'],
  ['GOLDEN GYM', '#17191c', '#f0b429'], ['PET PALACE', '#1c6f8c', '#ffffff'], ['BLUE PLATE DINER', '#174a7c', '#ffe9b8'], ['WASH & FOLD', '#3a7ca5', '#ffffff'],
  ['HARBOR COFFEE', '#4a2f20', '#f3e3cb'], ['VIDEO & GAMES', '#40307a', '#8ef0e0'], ['FRESH BAGELS', '#c4872e', '#2d1a08'], ['OPTICAL', '#e8e4da', '#1b3a57'],
  ['COASTAL GAS', '#c8102e', '#ffffff'], ['POLICE', '#12264a', '#ffffff'], ['LINCOLN ELEMENTARY', '#7a2e22', '#f8eeda'], ['ST. MARK\u2019S', '#efeae0', '#3a2f26'],
  ['REGULAR 3.89', '#111417', '#ffcf4a'], ['CAR WASH', '#0d7fa8', '#ffffff'], ['PUBLIC LIBRARY', '#4b5a43', '#f8f3e2'], ['FIRE STATION 4', '#a31f1a', '#ffffff'],
  ['MINI MART', '#e2711d', '#ffffff'], ['TIRES & BRAKES', '#1d1f22', '#ff6a3a'], ['FLOWERS', '#6d2f55', '#ffe3ee'], ['FOR LEASE', '#f4f1e8', '#a02a22'],
] as const;

/** Boards the malls draw from; the rest belong to landmarks. */
export const SHOPS = 20;
export const BOARD = { gas: 20, police: 21, school: 22, church: 23, price: 24, wash: 25, library: 26, fire: 27, mart: 28, diner: 14 } as const;

export function signAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = W * COLUMNS;
  canvas.height = H * ROWS;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas for the shop signs.');
  const draw = () => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    BOARDS.forEach(([name, board, ink], i) => {
      const x = (i % COLUMNS) * W, y = Math.floor(i / COLUMNS) * H;
      ctx.fillStyle = board;
      ctx.fillRect(x, y, W, H);
      ctx.fillStyle = ink;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(x + 26, y + H - 22, W - 52, 4);
      ctx.globalAlpha = 1;
      ctx.font = `600 ${name.length > 14 ? 60 : 74}px ${FONT}`;
      ctx.fillText(name, x + W / 2, y + H / 2 - 4, W - 48);
    });
  };
  draw();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  if (!document.fonts.check(`600 74px ${FONT}`)) {
    document.fonts.load(`600 74px ${FONT}`).then(() => {
      draw();
      map.needsUpdate = true;
    }, (error: unknown) => console.warn('The shop sign lettering did not load; using the fallback face.', error));
  }
  return map;
}
