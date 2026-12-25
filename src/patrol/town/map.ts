import type { MapMarker } from '../../ui/minimap';
import { halfWidth } from '../../world/lanes';
import { lateralX } from '../../world/road';
import { patrolRoad } from '../../world/roadProfile';
import { town } from './layout';

const WIDTH = { highway: 34, arterial: 26, local: 15 } as const;
const STYLE = {
  highway: ['#b6a06a', '#5d5233'], arterial: ['#8ca6b0', '#394f5b'], local: ['#6f858d', '#2f414a'],
} as const;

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
}
