/** What the race panel says on the circuit. Pure. */
import { LEVEL_NAMES, lapTime, type Level } from '../race/level';
import type { RaceView, ResultRow } from '../race/panel';
import { LAPS, lightsOn, order, sinceGo, type Race } from './race';

export interface Standing {
  readonly race: Race;
  readonly length: number;
  readonly player: number;
  readonly names: ReadonlyMap<number, string>;
  readonly level: Level;
  /** The player's best race time on this level in this car, and whether this race just set it. */
  readonly best: number | null;
  readonly newBest: boolean;
}

/** Seconds "Go" stays up after the lights go out. */
const GO_SHOWN = 1.5;

export const ordinal = (n: number): string => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
};

const view = (title: string, detail = '', big = false, rows: readonly ResultRow[] = []): RaceView =>
  ({ title, detail, big, rows });

function results(at: Standing, ids: readonly number[]): RaceView {
  const { race, player } = at;
  const place = ids.indexOf(player) + 1;
  const mine = race.runners.find((r) => r.id === player)!;
  const rows = ids.map((id): ResultRow => {
    const runner = race.runners.find((r) => r.id === id)!;
    const penalty = runner.penalty > 0 ? ` (+${runner.penalty} s)` : '';
    return { name: at.names.get(id) ?? '', time: runner.finished === null ? '' : lapTime(runner.finished) + penalty, you: id === player };
  });
  const title = place === 1 ? 'You win' : `You finished ${ordinal(place)}`;
  const best = at.newBest ? 'new best' : at.best !== null ? `best ${lapTime(at.best)}` : '';
  const lap = mine.bestLap === null ? '' : `fastest lap ${lapTime(mine.bestLap)}`;
  return view(title, [lap, best, 'Enter to race again'].filter(Boolean).join(' · '), false, rows);
}

export function standingView(at: Standing): RaceView {
  const { race, player } = at;
  if (race.phase === 'lights') {
    return view(lightsOn(race) === 0 ? '' : '●'.repeat(lightsOn(race)), `${LEVEL_NAMES[at.level]} · ${LAPS} laps · ${race.runners.length} cars`, true);
  }
  const ids = order(race, at.length);
  if (race.phase === 'finished') return results(at, ids);
  if (sinceGo(race) < GO_SHOWN) return view('Go', '', true);
  const mine = race.runners.find((r) => r.id === player)!;
  const lap = Math.min(LAPS, Math.max(1, mine.lap));
  const last = mine.lastLap === null ? '' : ` · last ${mine.lastDeleted ? 'deleted' : lapTime(mine.lastLap)}`;
  const penalty = mine.penalty > 0 ? ` · +${mine.penalty} s` : '';
  return view(
    `${ordinal(ids.indexOf(player) + 1)} of ${ids.length}`,
    `Lap ${lap}/${LAPS} · ${lapTime(race.time)}${last}${penalty}`,
  );
}
