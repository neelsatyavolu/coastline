/** Turns the state of a chase into the words, gauges and signs on the panel. */
import { lapTime } from '../race/level';
import { speedOf, type CarState } from '../car/physics';
import { worldX, type Vehicle } from '../traffic/sim/state';
import { speedIn } from '../ui/hud';
import { patrolRoad } from '../world/roadProfile';
import { whereabouts } from './calls';
import type { Panel, TurnSign } from './panel';
import { ESCAPE_GAP, HOLD, PATIENCE, type createPursuit } from './pursuit';
import { vehicleName } from './roadside';
import type { ShiftRun } from './shiftRun';
import { mapGuide, routeTo, type Route } from './town/route';
import type { Spot } from './town/spots';

type Units = 'mph' | 'kmh';
/** Seconds between looks at the map for the way to the suspect. */
const ROUTE_EVERY = 0.4;
/** A suspect further off than this has turned out of sight: the way there matters more than its next turn. */
const FOLLOW = 220;
/** How far ahead a turn is called, m. */
const CALL_TURN = 380;
/** Seconds at a standstill before the way back to the road is offered. */
const STRANDED = 3.5;
/** Seconds before a suspect sets off alone when a countdown starts. */
const LEAVING = 25;
/** Seconds the advice about a suspect stays up at the start. */
const TIP = 8;

export function distance(units: Units, m: number): string {
  if (units === 'mph') return m > 400 ? `${(m / 1609.344).toFixed(1)} mi` : `${Math.round(m * 3.281 / 10) * 10} ft`;
  return m > 950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 5) * 5} m`;
}
const fast = (units: Units, v: number): string => `${speedIn(units, v)} ${units === 'mph' ? 'mph' : 'km/h'}`;

export interface ChaseView {
  readonly pursuit: ReturnType<typeof createPursuit>;
  readonly car: CarState;
  readonly suspect: CarState;
  readonly gap: number;
  readonly units: Units;
  readonly dt: number;
  readonly name: string;
  readonly backup: { readonly gap: number; readonly pinning: boolean; readonly ramming: boolean } | null;
  readonly shift: ShiftRun | null;
  /** Where the suspect is pulled over, before it runs. */
  readonly where: Spot | null;
  readonly health: number;
  readonly siren: string;
  /** Pulled over from the kerb rather than sent by dispatch. */
  readonly roadside: boolean;
  /** Beside somewhere that mends the cruiser. */
  readonly repair: boolean;
}

/** The one thing to do now, given the seconds the suspect and the cruiser have been at a standstill. */
function todo({ pursuit, gap, shift, roadside, repair, health }: ChaseView, still: number, stranded: number, tip: number): string {
  const { outcome, lost, held, disabled, surrendered, contained, waiting } = pursuit;
  if (outcome && shift) return shift.over ? 'Shift over' : 'Next call coming in';
  if (outcome) return roadside ? 'R or X to go back to the curb' : 'R or X for another chase';
  // In a chase, stopping lets them get away: only a car near its end is worth it.
  if (repair && (waiting ? health < 0.97 : gap > FOLLOW && health < 0.5)) return 'Stop here for repairs';
  if (shift && stranded > STRANDED) return 'Stuck? R puts you back on the road';
  if (waiting) {
    const left = Math.ceil(PATIENCE - pursuit.waited);
    return left > LEAVING ? 'Get there before they leave' : `They’ll leave in ${left} s`;
  }
  if (lost) return `Losing them: ${Math.ceil(pursuit.slipping)} s`;
  if (held) return `Hold still: ${(HOLD - held).toFixed(1)} s`;
  if (surrendered) return 'Giving up. Stop alongside';
  if (disabled) return 'Disabled. Stop alongside';
  if (contained) return 'Boxed in. Stop alongside';
  if (still > 1.2) return 'Block them in, front and back';
  if (shift && tip > 0 && gap <= FOLLOW) return shift.call.tip;
  return gap > FOLLOW ? 'Catch up. Follow the line on the map' : gap > 35 ? 'Close in' : 'Tap a rear corner to spin them';
}

/** The way starts right here and leads off behind the car. */
function facesAway({ points: [x0, z0, x1, z1] }: Route, car: CarState): boolean {
  if (x0 === undefined || z0 === undefined || x1 === undefined || z1 === undefined) return false;
  const along = Math.sin(car.heading) * (x1 - x0) - Math.cos(car.heading) * (z1 - z0);
  return Math.hypot(car.x - x0, car.z - z0) < 25 && along < -0.7 * Math.hypot(x1 - x0, z1 - z0);
}

export function createChaseReadout(panel: Panel) {
  let route: Route | null = null;
  let next = 0;
  /** Seconds the suspect has been at a standstill. */
  let still = 0;
  /** Seconds the cruiser has been spent trying to move, away from the suspect. */
  let stranded = 0;
  /** Seconds left of the tip on how to stop them, which runs once they are in reach. */
  let tip = TIP;
  let last: { readonly x: number; readonly z: number } = { x: 0, z: 0 };

  const sign = (view: ChaseView): TurnSign | null => {
    const { pursuit, gap, units, car } = view;
    if (!patrolRoad || pursuit.outcome) return null;
    if (pursuit.waiting || gap > FOLLOW) {
      if (route && facesAway(route, car)) return { side: 'left', title: 'Turn around', detail: distance(units, route.length) };
      const turn = route?.turn;
      return turn && turn.side !== 'straight' && turn.distance < CALL_TURN
        ? { side: turn.side, title: turn.street, detail: distance(units, turn.distance) } : null;
    }
    const { branch } = pursuit;
    if (pursuit.disabled || (branch !== 'left' && branch !== 'right')) return null;
    return { side: branch, title: `Turning ${branch}`, detail: 'Suspect' };
  };

  return {
    roadside(scanned: Vehicle | undefined, manual: boolean, car: CarState, units: Units): void {
      mapGuide.route = [];
      panel.show(scanned ? {
        title: vehicleName(scanned), todo: 'Press Enter to light them up',
        detail: `${fast(units, Math.hypot(scanned.v, scanned.vu))}  ·  ${distance(units, Math.hypot(worldX(scanned) - car.x, -scanned.s - car.z))}`,
        note: manual ? 'Target locked' : 'Click a car, or use Z and X, to choose another. B on a gamepad lights them up',
      } : {
        title: 'Roadside patrol', todo: manual ? 'Pick another car' : 'Wait for a passing driver',
        note: 'Click a car, or use Z and X',
      });
    },
    chase(view: ChaseView): void {
      const { pursuit, car, suspect, gap, units, dt, name, backup, shift, where, health, siren } = view;
      const { outcome, waiting } = pursuit;
      next -= dt;
      if (waiting || pursuit.elapsed <= dt) tip = TIP;
      else if (gap <= FOLLOW) tip -= dt;
      // It fades rather than stops, so the advice holds while they shuffle back and forth.
      still = waiting ? 0 : speedOf(suspect) < 2 ? Math.min(3, still + dt) : Math.max(0, still - dt);
      // The same for a cruiser that is wedged: rocking to and fro does not clear it, driving off does.
      const wedged = gap > 35 && speedOf(car) < 2 && Math.max(car.throttle, car.brake) > 0.3;
      // Put back on the road since the last frame: further than a slow car could have rolled.
      const lifted = Math.hypot(car.x - last.x, car.z - last.z) > 2;
      last = { x: car.x, z: car.z };
      stranded = gap <= 35 || lifted || speedOf(car) > 6 ? 0 : wedged ? Math.min(STRANDED + 4, stranded + dt) : Math.max(0, stranded - dt);
      if (patrolRoad && next <= 0) {
        next = ROUTE_EVERY;
        route = !outcome && (waiting || gap > FOLLOW * 0.7) ? routeTo(car, suspect) : null;
        mapGuide.route = route?.points ?? [];
      }
      const bearing = Math.atan2(suspect.x - car.x, car.z - suspect.z) - car.heading;
      const side = Math.abs(Math.sin(bearing)) > 0.6 ? Math.sin(bearing) > 0 ? 'right' : 'left'
        : Math.cos(bearing) > 0 ? 'ahead' : 'behind';
      const battered = health < 0.985;
      const call = shift ? `Call ${shift.number} of ${shift.calls.length}  ·  ${shift.points.toLocaleString('en-US')} pts` : undefined;
      if (outcome) {
        const closed = shift?.closed;
        panel.show({
          call, title: outcome === 'caught' ? 'Suspect stopped' : 'Suspect got away', todo: todo(view, still, stranded, tip),
          figure: closed ? `+${closed.points.toLocaleString('en-US')}` : undefined,
          detail: `Pursuit time ${lapTime(pursuit.elapsed)}`,
          note: closed?.lines.map((l) => `${l.label} ${l.points < 0 ? '−' : ''}${Math.abs(l.points)}`).join(', '),
          gauges: shift && battered ? [{ id: 'cruiser', value: health, text: `${Math.round(health * 100)}%`, warn: health < 0.5 }] : [],
        });
        return;
      }
      const cruiser = { id: 'cruiser', value: health, text: `${Math.round(health * 100)}%`, warn: health < 0.5 } as const;
      if (waiting) {
        panel.show({
          call, title: name, todo: todo(view, still, stranded, tip), turn: sign(view),
          detail: `${where ? whereabouts(where).replace(/^./, (c) => c.toUpperCase()) : ''}  ·  ${distance(units, route?.length ?? gap)}`,
          gauges: battered ? [cruiser] : [],
        });
        return;
      }
      panel.show({
        call, title: name, todo: todo(view, still, stranded, tip), losing: pursuit.lost > 0, turn: sign(view),
        figure: fast(units, speedOf(suspect)),
        hold: pursuit.held ? pursuit.held / HOLD : undefined,
        gauges: [
          { id: 'gap', value: 1 - gap / ESCAPE_GAP, text: `${distance(units, gap)} ${side}`, warn: gap > ESCAPE_GAP * 0.6 },
          { id: 'suspect', value: 1 - pursuit.wreckage, text: `${Math.round((1 - pursuit.wreckage) * 100)}%` },
          ...(battered ? [cruiser] : []),
        ],
        gear: patrolRoad ? [
          { id: 'spikes', wait: pursuit.gear.wait.spikes }, { id: 'roadblock', wait: pursuit.gear.wait.roadblock },
        ] : undefined,
        note: `${!backup ? 'Backup on the way' : backup.pinning ? 'Backup is pinning them' : backup.ramming ? 'Backup closing in'
          : `Backup ${distance(units, backup.gap)} away`}  ·  Siren: ${siren}`,
      });
    },
  };
}
