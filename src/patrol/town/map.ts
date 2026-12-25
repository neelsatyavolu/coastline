import type { MapMarker } from '../../ui/minimap';
import { halfWidth } from '../../world/lanes';
import { lateralX } from '../../world/road';
import { patrolRoad } from '../../world/roadProfile';
import { town } from './layout';
import { sampleAt } from './path';
import { mapGuide } from './route';
import type { SiteKind } from './sites';

const WIDTH = { highway: 34, arterial: 26, local: 15 } as const;
const STYLE = {
  highway: ['#d3dbdc', '#566a75'], arterial: ['#8ca6b0', '#394f5b'], local: ['#6f858d', '#2f414a'],
} as const;

/** Landmarks worth finding on the map: places that mend the cruiser stand out from the rest. */
const PLACES: Partial<Record<SiteKind, { readonly size: number; readonly colour: string }>> = {
  police: { size: 7, colour: '#56acff' }, gas: { size: 6, colour: '#35b98d' },
  school: { size: 4, colour: '#8d9da3' }, church: { size: 4, colour: '#8d9da3' }, library: { size: 4, colour: '#8d9da3' },
  fire: { size: 4, colour: '#8d9da3' }, diner: { size: 4, colour: '#8d9da3' },
};
/** Most street names shown at once, and how far apart, in 200ths of the map. */
const NAMES = 3;
const NAMES_APART = 46;

/** The coast highway as one band, for patrol on the highway. */
function drawCoastRoad(pen: CanvasRenderingContext2D, z: number, reach: number, unit: number, scale: number): void {
  for (const pass of [0, 1]) {
    pen.beginPath();
    for (let s = -z - reach; s <= -z + reach; s += 8) {
      const x = lateralX(s, 0);
      if (s === -z - reach) pen.moveTo(x, -s);
      else pen.lineTo(x, -s);
    }
    pen.strokeStyle = STYLE.highway[pass]!;
    pen.lineWidth = Math.max(2 * halfWidth(-z), 6 * unit / scale) - pass * 2 * unit / scale;
    pen.stroke();
  }
}

/** Heading-up map shared by the cruiser terminal and the HUD, drawn from the town's streets
 * or, on the highway, the coast road. */
export function drawTownMap(
  pen: CanvasRenderingContext2D, width: number, height: number, x: number, z: number,
  heading: number, markers: readonly MapMarker[],
): void {
  const target = markers.find((m) => m.kind === 'rival');
  const radius = Math.max(400, target ? Math.hypot(target.u - x, -target.s - z) * 1.15 : 0);
  const scale = Math.min(width, height) * 0.5 / radius;
  const unit = Math.min(width, height) / 200;
  const reach = Math.hypot(width, height) / (2 * scale) + 40;
  pen.save();
  pen.beginPath();
  pen.rect(0, 0, width, height);
  pen.clip();
  pen.translate(width / 2, height / 2);
  pen.rotate(-heading);
  pen.scale(scale, scale);
  pen.translate(-x, -z);
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  if (!patrolRoad) drawCoastRoad(pen, z, reach, unit, scale);
  // Smaller streets first, so the main roads draw over their ends.
  else for (const cls of ['local', 'arterial', 'highway'] as const) {
    for (const pass of [0, 1]) {
      pen.beginPath();
      for (const road of town().roads) {
        if (road.cls !== cls) continue;
        const p = road.path.points;
        const n = p.length / 2;
        const mx = p[2 * (n >> 1)]!, mz = p[2 * (n >> 1) + 1]!;
        if (Math.abs(mx - x) > reach + road.path.length / 2 || Math.abs(mz - z) > reach + road.path.length / 2) continue;
        const stride = Math.max(1, Math.floor(4 / Math.max(0.05, scale * 6)));
        pen.moveTo(p[0]!, p[1]!);
        for (let i = stride; i < n; i += stride) pen.lineTo(p[2 * i]!, p[2 * i + 1]!);
        pen.lineTo(p[2 * n - 2]!, p[2 * n - 1]!);
      }
      pen.strokeStyle = STYLE[cls][pass]!;
      pen.lineWidth = Math.max(WIDTH[cls], (cls === 'local' ? 3.5 : 6) * unit / scale) - pass * 2 * unit / scale;
      pen.stroke();
    }
  }
  const { route } = mapGuide;
  if (patrolRoad && route.length > 2) {
    pen.beginPath();
    for (let i = 0; i < route.length; i += 2) pen.lineTo(route[i]!, route[i + 1]!);
    pen.strokeStyle = '#071318';
    pen.lineWidth = 7 * unit / scale;
    pen.stroke();
    pen.strokeStyle = '#ffb22e';
    pen.lineWidth = 4.4 * unit / scale;
    pen.stroke();
  }
  if (patrolRoad) for (const site of town().sites) {
    const look = PLACES[site.kind];
    if (!look || Math.hypot(site.x - x, site.z - z) > reach) continue;
    const half = look.size / 2 * unit / scale;
    pen.save();
    pen.translate(site.x, site.z);
    pen.rotate(heading);
    pen.fillStyle = '#071318';
    pen.fillRect(-half * 1.35, -half * 1.35, half * 2.7, half * 2.7);
    pen.fillStyle = look.colour;
    pen.fillRect(-half, -half, half * 2, half * 2);
    pen.restore();
  }
  const dot = (a: number, b: number, r: number, colour: string) => {
    pen.beginPath();
    pen.arc(a, b, r * unit / scale, 0, Math.PI * 2);
    pen.fillStyle = colour;
    pen.fill();
  };
  for (const m of markers) if (m.kind === 'traffic') dot(m.u, -m.s, 1.5, '#c4cfd1');
  for (const m of markers) {
    if (m.kind !== 'police' && m.kind !== 'rival') continue;
    dot(m.u, -m.s, 6, '#071318');
    dot(m.u, -m.s, 4.5, m.kind === 'police' ? '#56acff' : '#ffb22e');
  }
  pen.translate(x, z);
  pen.rotate(heading);
  pen.scale(unit / scale, unit / scale);
  pen.beginPath();
  pen.moveTo(0, -9);
  pen.lineTo(6, 6);
  pen.lineTo(0, 3);
  pen.lineTo(-6, 6);
  pen.closePath();
  pen.fillStyle = '#5baeff';
  pen.fill();
  pen.strokeStyle = '#fff';
  pen.lineWidth = 1.6;
  pen.stroke();
  pen.restore();
  if (patrolRoad) drawNames(pen, width, height, x, z, heading, scale, unit);
}

/** The main roads' names and the point halfway along each. */
let middles: readonly { name: string; x: number; z: number }[] | null = null;

/** Names of the main roads on show, upright, each beside its own road. */
function drawNames(
  pen: CanvasRenderingContext2D, width: number, height: number, x: number, z: number, heading: number, scale: number, unit: number,
): void {
  const cos = Math.cos(heading), sin = Math.sin(heading);
  pen.save();
  pen.font = `600 ${Math.max(11, 9.5 * unit)}px "Barlow Semi Condensed", sans-serif`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.lineJoin = 'round';
  pen.lineWidth = 3 * unit;
  pen.strokeStyle = '#071318';
  pen.fillStyle = '#f1f4f0';
  const placed: { name: string; px: number; py: number }[] = [];
  middles ??= town().roads.filter((r) => r.cls !== 'local').map(({ name, path }) => ({ name, ...sampleAt(path, path.length / 2) }));
  const roads = middles.map((p) => ({ name: p.name, dx: p.x - x, dz: p.z - z })).sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz));
  for (const { name, dx, dz } of roads) {
    if (placed.length >= NAMES) break;
    const px = width / 2 + (dx * cos + dz * sin) * scale, py = height / 2 + (dz * cos - dx * sin) * scale;
    const half = pen.measureText(name).width / 2 + 3 * unit;
    if (px < half || px > width - half || py < 8 * unit || py > height - 8 * unit) continue;
    // Clear of the driver's own arrow and of the names already down.
    if (Math.hypot(px - width / 2, py - height / 2) < 26 * unit) continue;
    if (placed.some((o) => o.name === name || Math.hypot(o.px - px, (o.py - py) * 2) < NAMES_APART * unit)) continue;
    pen.strokeText(name, px, py);
    pen.fillText(name, px, py);
    placed.push({ name, px, py });
  }
  pen.restore();
}
