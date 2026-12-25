/**
 * The road strip: the next 600 m drawn straight, bottom to top, with its lanes,
 * the traffic and any police. A little of the road behind is kept for whatever
 * is chasing.
 */
import { drawTownMap } from '../patrol/town/map';
import { createRateClock } from '../core/rateClock';
import { halfWidth, laneCount, LANE_WIDTH } from '../world/lanes';
import { lateralX } from '../world/road';

export const MAP_AHEAD = 600;
export const MAP_BEHIND = 60;
export const MAP_RATE = 30;

/** Metres between samples of the road's shape. */
const ROW_STEP = 10;
/** Half width of the widest road, three lanes each way, which fills the strip. */
const WIDEST = 12.4;
const MARGIN = 6;
/** Offsets of the painted lines on the one-lane road (see world/landmarks/lanePaint.ts). */
const EDGE_LINE = 3.75;
const FIRST_DIVIDER = 3.65;

/** Something on the road to show: a vehicle at distance `s` and offset `u`. */
export interface MapMarker {
  readonly s: number;
  readonly u: number;
  readonly kind: 'traffic' | 'police' | 'rival' | 'friend';
  /** A friend's own colour. */
  readonly colour?: string;
  /** The way it is driving: 1 towards increasing distance. */
  readonly dir?: 1 | -1;
}

export interface MapPlayer {
  readonly s: number;
  readonly u: number;
  /** False while the car points back up the road; the strip then turns round with it. */
  readonly forward: boolean;
  readonly gridHeading?: number;
}

/** One sample across the road, in strip pixels. */
export interface MapRow {
  /** Metres ahead of the player. */
  readonly ahead: number;
  readonly y: number;
  readonly left: number;
  readonly right: number;
  readonly edges: readonly [number, number];
  /** Lane dividers here, inner pair first. */
  readonly dividers: readonly number[];
}

export interface MapMark {
  readonly x: number;
  readonly y: number;
  readonly kind: MapMarker['kind'];
  /** Driving against the player. */
  readonly oncoming: boolean;
  readonly colour?: string;
}

export interface StripLayout {
  readonly rows: readonly MapRow[];
  /** In drawing order: police last, on top. */
  readonly marks: readonly MapMark[];
  readonly player: { readonly x: number; readonly y: number };
}

export function stripLayout(
  player: MapPlayer, markers: readonly MapMarker[] = [], width: number, height: number,
): StripLayout {
  const way = player.forward ? 1 : -1;
  const x = (across: number): number => width / 2 + (across * (width / 2 - MARGIN)) / WIDEST;
  const y = (ahead: number): number => height - ((ahead + MAP_BEHIND) * height) / (MAP_AHEAD + MAP_BEHIND);

  const rows = Array.from({ length: (MAP_AHEAD + MAP_BEHIND) / ROW_STEP + 1 }, (_, i): MapRow => {
    const ahead = i * ROW_STEP - MAP_BEHIND;
    const s = player.s + ahead * way;
    const lanes = laneCount(s);
    const extra = (lanes - 1) * LANE_WIDTH;
    const half = halfWidth(s);
    // A divider appears once the lane beyond it is full width, as on the road.
    const dividers = [1, 2].filter((k) => lanes >= k + 0.98).flatMap((k) => {
      const at = FIRST_DIVIDER + (k - 1) * LANE_WIDTH;
      return [x(-at), x(at)];
    });
    return { ahead, y: y(ahead), left: x(-half), right: x(half), edges: [x(-EDGE_LINE - extra), x(EDGE_LINE + extra)], dividers };
  });

  const marks = markers.flatMap((marker): MapMark[] => {
    const ahead = (marker.s - player.s) * way;
    if (!(ahead >= -MAP_BEHIND && ahead <= MAP_AHEAD) || !Number.isFinite(marker.u)) return [];
    return [{ x: x(marker.u * way), y: y(ahead), kind: marker.kind, oncoming: (marker.dir ?? way) !== way, ...(marker.colour && { colour: marker.colour }) }];
  }).sort((a, b) => Number(a.kind === 'police') - Number(b.kind === 'police'));

  return { rows, marks, player: { x: x(player.u * way), y: y(0) } };
}

export interface Minimap {
  /** Counts a frame; true when the strip should be drawn again. */
  due(dt: number): boolean;
  draw(player: MapPlayer, markers?: readonly MapMarker[]): void;
}

/** Dash and gap of a lane divider, pixels. */
const DASH = 4;

/** Builds the strip inside `parent` (the HUD). */
export function createMinimap(parent: HTMLElement): Minimap {
  const canvas = document.createElement('canvas');
  canvas.className = 'minimap';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The road ahead, with traffic');
  parent.appendChild(canvas);
  const context = canvas.getContext('2d');
  if (!context) console.warn('The road strip cannot be drawn here.');
  const style = getComputedStyle(document.documentElement);
  const token = (name: string): string => style.getPropertyValue(name).trim();
  const colour = { sea: token('--sea'), fog: token('--fog'), haze: token('--haze'), line: token('--line'), police: token('--redline') };
  const clock = createRateClock(MAP_RATE);

  const line = (pen: CanvasRenderingContext2D, rows: readonly MapRow[], at: (row: MapRow) => number | undefined): void => {
    pen.beginPath();
    let drawing = false;
    for (const row of rows) {
      const x = at(row);
      if (x !== undefined) pen[drawing ? 'lineTo' : 'moveTo'](x, row.y);
      drawing = x !== undefined;
    }
    pen.stroke();
  };

  const paint = (pen: CanvasRenderingContext2D, { rows, marks, player }: StripLayout, scroll: number): void => {
    pen.globalAlpha = 0.16;
    pen.fillStyle = colour.fog;
    pen.beginPath();
    for (const row of rows) pen.lineTo(row.left, row.y);
    for (let i = rows.length - 1; i >= 0; i--) pen.lineTo(rows[i]!.right, rows[i]!.y);
    pen.fill();

    pen.lineWidth = 1;
    pen.strokeStyle = colour.fog;
    pen.globalAlpha = 0.6;
    for (const side of [0, 1] as const) line(pen, rows, (row) => row.edges[side]);
    pen.globalAlpha = 0.5;
    pen.setLineDash([DASH, DASH]);
    // The dashes pass under the car as the road does.
    pen.lineDashOffset = scroll;
    for (let i = 0; i < 4; i++) line(pen, rows, (row) => row.dividers[i]);
    pen.setLineDash([]);
    pen.globalAlpha = 1;
    pen.lineWidth = 1.5;
    pen.strokeStyle = colour.line;
    line(pen, rows, (row) => (row.left + row.right) / 2);

    for (const mark of marks) {
      // Police and a rival are larger and outlined, so they stand out from traffic.
      const singled = mark.kind !== 'traffic';
      const [w, h] = singled ? [7, 10] : [5, 8];
      pen.globalAlpha = !singled && mark.oncoming ? 0.75 : 1;
      pen.fillStyle = mark.colour ?? (mark.kind === 'police' ? colour.police
        : mark.kind === 'rival' ? colour.line : mark.oncoming ? colour.haze : colour.fog);
      pen.fillRect(mark.x - w / 2, mark.y - h / 2, w, h);
      if (!singled) continue;
      pen.lineWidth = 1;
      pen.strokeStyle = colour.fog;
      pen.strokeRect(mark.x - w / 2, mark.y - h / 2, w, h);
    }

    pen.globalAlpha = 1;
    pen.fillStyle = colour.line;
    pen.strokeStyle = colour.sea;
    pen.lineWidth = 1.5;
    pen.beginPath();
    pen.moveTo(player.x, player.y - 8);
    pen.lineTo(player.x + 5.5, player.y + 6);
    pen.lineTo(player.x - 5.5, player.y + 6);
    pen.closePath();
    pen.fill();
    pen.stroke();
  };

  return {
    due: (dt) => clock.due(dt),
    draw(player, markers) {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!context || !width || !height) return;
      const ratio = Math.min(devicePixelRatio, 2);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      if (player.gridHeading !== undefined) {
        // The patrol map works in world space; road coordinates are only the same in town.
        const world = (markers ?? []).map((m) => ({ ...m, u: lateralX(m.s, m.u) }));
        drawTownMap(context, width, height, lateralX(player.s, player.u), -player.s, player.gridHeading, world);
        return;
      }
      const pixelsPerMetre = height / (MAP_AHEAD + MAP_BEHIND);
      const scroll = (player.s * (player.forward ? 1 : -1) * pixelsPerMetre) % (DASH * 2);
      paint(context, stripLayout(player, markers, width, height), scroll);
    },
  };
}
