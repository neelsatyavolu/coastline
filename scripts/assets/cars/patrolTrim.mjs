// Contours and printed legends shared by the sculpted wheel and the dashboard.
import { CatmullRomCurve3, ExtrudeGeometry, PlaneGeometry, Shape, TubeGeometry, Vector3 } from 'three';
import sharp from 'sharp';

const contour = (points) => new CatmullRomCurve3(points.map(([x, y]) => new Vector3(x, y, 0)), true);
export const piping = (points, radius) => new TubeGeometry(contour(points), points.length * 5, radius, 6, true);

// Depth runs behind the front face (z = 0), including the rolled edge.
export function mould(points, depth, bevel) {
  const path = contour(points).getPoints(points.length * 4);
  const shape = new Shape();
  shape.moveTo(path[0].x, path[0].y);
  for (const point of path.slice(1)) shape.lineTo(point.x, point.y);
  return new ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3,
  }).translate(0, 0, bevel - depth);
}

// A small atlas keeps the lettering sharp without rendering a mesh per glyph.
const rows = [
  ['DODGE', 9], ['SRS AIRBAG', 6], ['OK', 5], ['SET +', 5], ['SET –', 5], ['RES', 5], ['CANC', 5],
  ['START', 6], ['STOP', 6], ['AUTO', 6], ['VOL', 6], ['AUX', 6], ['PRND', 6], ['ST  827', 8],
  ['HIGHWAY PATROL', 6], ['F1', 6], ['F2', 6], ['F3', 6], ['F4', 6], ['F5', 6], ['F6', 6], ['98.1', 8],
  ['FM    89.7    95.1    98.1    101.3    105.7', 4.5], ['RADIO    MEDIA    CLIMATE    APPS', 5],
];
export async function inscriptions(doc) {
  const labels = rows.map(([name, size], i) =>
    `<text x="320" y="${i * 48 + 24 + size * 1.45}" font-size="${size * 4}" letter-spacing="${i ? 1 : 6}">${name}</text>`);
  const svg = `<svg width="640" height="${rows.length * 48}" xmlns="http://www.w3.org/2000/svg">
    <g fill="#edf4f7" text-anchor="middle" font-family="sans-serif" font-weight="bold" xml:space="preserve">${labels.join('')}</g></svg>`;
  return doc.createTexture('Legends').setMimeType('image/png').setImage(await sharp(Buffer.from(svg)).png().toBuffer());
}

export function label(name, width, height) {
  const i = rows.findIndex(([text]) => text === name);
  const panel = new PlaneGeometry(width, height);
  const uv = panel.attributes.uv;
  const span = Math.min(0.99, rows[i][1] * name.length * (i ? 0.0055 : 0.006));
  for (let k = 0; k < uv.count; k++) {
    uv.setXY(k, 0.5 + (uv.getX(k) - 0.5) * span, (i + 0.95 - uv.getY(k) * 0.9) / rows.length);
  }
  return panel;
}
