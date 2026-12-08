/** What the race panel says. Pure. */
import { distanceIn } from '../ui/hud';
import { FINISH } from './course';
import { LEVEL_NAMES, lapTime, type Level } from './level';
import { PLAYER, ordinal, type Race } from './standings';

export interface RaceView {
  readonly title: string;
  readonly detail: string;
  /** The countdown, drawn large. */
  readonly big: boolean;
  /** The finishing order, once the player is home. */
  readonly rows: readonly ResultRow[];
}

export interface ResultRow {
  readonly name: string;
  /** The finishing time, or empty while still racing. */
  readonly time: string;
  readonly you: boolean;
}

export interface Situation {
  readonly race: Race | null;
  /** Ids in running order. */
  readonly order: readonly number[];
  readonly names: ReadonlyMap<number, string>;
  readonly playerS: number;
  readonly level: Level;
  readonly units: 'mph' | 'kmh';
  /** Why the last race stopped early, if it did. */
  readonly cancelled: string | null;
  /** The player's best time on this level in this car. */
  readonly best: number | null;
  /** The player's time just set a new best. */
  readonly newBest: boolean;
}

/** Seconds the green light shows as "Go". */
const GO_SHOWN = 1.2;
const FEET = 3.28084;
const FINAL_STRETCH = 300;

const left = (metres: number, units: 'mph' | 'kmh'): string => {
  if (metres >= FINAL_STRETCH) return `${distanceIn(units, metres)} ${units === 'mph' ? 'mi' : 'km'}`;
  return units === 'kmh' ? `${Math.round(metres)} m` : `${Math.round((metres * FEET) / 10) * 10} ft`;
};

const view = (title: string, detail = '', big = false, rows: readonly ResultRow[] = []): RaceView =>
  ({ title, detail, big, rows });

function results(at: Situation, race: Race): RaceView {
  const place = at.order.indexOf(PLAYER) + 1;
  const mine = race.finishers.find((f) => f.id === PLAYER);
  const rows = at.order.map((id): ResultRow => {
    const done = race.finishers.find((f) => f.id === id);
    return { name: at.names.get(id) ?? '', time: done ? lapTime(done.time) : '', you: id === PLAYER };
  });
  const title = place === 1 ? 'You win' : `You finished ${ordinal(place)}`;
  const time = mine ? lapTime(mine.time) : '';
  const best = at.newBest ? 'new best' : at.best !== null ? `best ${lapTime(at.best)}` : '';
  return view(title, [time, best, 'Enter to race again'].filter(Boolean).join(' · '), false, rows);
}

export function raceView(at: Situation): RaceView | null {
  const { race } = at;
  if (!race) {
    if (at.cancelled) return view('Race stopped', `${at.cancelled} · Enter to restart`);
    return null;
  }
  if (race.phase === 'countdown') {
    return view(String(Math.ceil(race.count - 1e-6)), `${LEVEL_NAMES[at.level]} · ${at.order.length} cars`, true);
  }
  if (race.phase === 'finished') return results(at, race);
  if (race.time < GO_SHOWN) return view('Go', '', true);
  const place = at.order.indexOf(PLAYER) + 1;
  return view(
    `${ordinal(place)} of ${at.order.length}`,
    `${lapTime(race.time)} · ${left(Math.max(0, FINISH - at.playerS), at.units)} to go`,
  );
}
