/** The green guide boards on the gantries: painted once onto one canvas, then laid as quads. Names are invented. */
import * as THREE from 'three';
import { hazed } from '../atmosphere';
import type { Kit } from '../landmarks/kit';
import { S } from '../landmarks/surfaces';
import { roadSlopeX, roadY } from '../road';
import { sceneX } from '../lanes';
import { CLEARANCE, type Gantry } from './gantries';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const COLUMNS = 2;
const ROWS = 4;
const CELL_W = 1024;
const CELL_H = 288;
const GREEN = '#0d5c43';
const WHITE = '#f2f0e8';

/** Up the road, then down it, for each of four boards. */
const BOARDS: ReadonlyArray<readonly [readonly [string, number][], readonly [string, number][]]> = [
  [[['Pelican Point', 6], ['Kestrel Bay', 23]], [['Marrow Cove', 9], ['Port Alder', 31]]],
  [[['Halyard', 4], ['Sandpiper Beach', 17]], [['Ashfield', 12], ['Marrow Cove', 26]]],
  [[['Kestrel Bay', 11], ['Driftwood', 38]], [['Port Alder', 7], ['Ashfield', 19]]],
  [[['Sandpiper Beach', 8], ['Halyard', 29]], [['Driftwood', 5], ['Pelican Point', 21]]],
];

function arrow(c: CanvasRenderingContext2D, x: number, y: number): void {
  c.fillStyle = WHITE;
  c.beginPath();
  c.moveTo(x - 7, y - 26);
  c.lineTo(x + 7, y - 26);
  c.lineTo(x + 7, y + 4);
  c.lineTo(x + 20, y + 4);
  c.lineTo(x, y + 28);
  c.lineTo(x - 20, y + 4);
  c.lineTo(x - 7, y + 4);
  c.fill();
}

function paintBoard(c: CanvasRenderingContext2D, lines: readonly [string, number][]): void {
  c.fillStyle = GREEN;
  c.beginPath();
  c.roundRect(4, 4, CELL_W - 8, CELL_H - 8, 18);
  c.fill();
  c.strokeStyle = WHITE;
  c.lineWidth = 7;
  c.beginPath();
  c.roundRect(16, 16, CELL_W - 32, CELL_H - 32, 12);
  c.stroke();
  c.fillStyle = WHITE;
  c.textBaseline = 'middle';
  c.font = `600 74px ${FONT}`;
  lines.forEach(([name, miles], i) => {
    const y = 72 + i * 86;
    c.textAlign = 'left';
    c.fillText(name, 60, y, CELL_W * 0.62);
    c.textAlign = 'right';
    c.fillText(String(miles), CELL_W - 60, y);
  });
  for (const x of [CELL_W * 0.3, CELL_W * 0.7]) arrow(c, x, CELL_H - 50);
}

export interface BoardMaterial {
  readonly material: THREE.Material;
  dispose(): void;
}

export async function createBoardMaterial(): Promise<BoardMaterial> {
  try {
    await document.fonts.load(`600 74px ${FONT}`);
  } catch (error) {
    console.warn('The gantry lettering did not load; using the fallback face.', error);
  }
  const canvas = document.createElement('canvas');
  canvas.width = CELL_W * COLUMNS;
  canvas.height = CELL_H * ROWS;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('No 2D canvas for the gantry signs.');
  BOARDS.forEach((pair, row) => pair.forEach((lines, column) => {
    c.save();
    c.translate(column * CELL_W, row * CELL_H);
    paintBoard(c, lines);
    c.restore();
  }));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.45, metalness: 0.1 });
  material.onBeforeCompile = (shader) => {
    // Retroreflective sheeting stays legible against the light.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.24;');
  };
  material.customProgramCacheKey = () => 'gantry-board';
  return { material: hazed(material), dispose: () => { texture.dispose(); material.dispose(); } };
}

/** Board faces for the gantries in a chunk, as one geometry; their steel backs go into `kit`. */
export function boardGeometry(kit: Kit, s0: number, gantries: readonly Gantry[]): THREE.BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const normal: number[] = [];
  for (const g of gantries) {
    const slope = roadSlopeX(g.s);
    const n = Math.hypot(1, slope);
    const forward = [slope / n, 0, -1 / n] as const;
    const right = [1 / n, 0, slope / n] as const;
    const width = g.lanes === 3 ? 10.2 : 7.2;
    const height = 3;
    const base = roadY(g.s) + CLEARANCE + 0.25;
    for (const dir of [1, -1] as const) {
      // Up-road traffic keeps to the seaward lanes and reads the board on the near face.
      const middle = dir * (g.lanes * 3.5) / 2 + dir * 0.4;
      const cx = sceneX(g.s, 0) + right[0] * middle - forward[0] * dir * 0.75;
      const cz = -(g.s - s0) + right[2] * middle - forward[2] * dir * 0.75;
      // Faces towards the oncoming traffic: back along `forward` for dir 1.
      const face = [-forward[0] * dir, 0, -forward[2] * dir] as const;
      const across = [right[0] * dir, 0, right[2] * dir] as const;
      const corner = (a: number, b: number): number[] =>
        [cx + across[0] * a * width / 2 + face[0] * 0.08, base + b * height, cz + across[2] * a * width / 2 + face[2] * 0.08];
      const quad = [corner(-1, 0), corner(1, 0), corner(1, 1), corner(-1, 0), corner(1, 1), corner(-1, 1)];
      const [u0, v0] = [(dir === 1 ? 0 : 1) / COLUMNS, 1 - (g.board + 1) / ROWS];
      const [u1, v1] = [u0 + 1 / COLUMNS, v0 + 1 / ROWS];
      const uvs = [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]];
      for (let i = 0; i < 6; i++) {
        position.push(...quad[i]!);
        uv.push(...uvs[i]!);
        normal.push(...face);
      }
      kit.block(S.galvanised, [width + 0.2, height + 0.2, 0.12], [cx, base + height / 2, cz], [0, Math.atan2(face[0], face[2]), 0]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeBoundingSphere();
  return geometry;
}
