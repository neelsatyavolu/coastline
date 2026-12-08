/**
 * The race: five red lights come on one a second, hold, and go out; then laps,
 * lap times, the running order and the finish. The grid stands just behind the
 * line, so a car starts on lap 0 and its first crossing begins lap 1.
 *
 * Track limits: the white lines are the edge of the track, and a car wholly
 * beyond one has left it. Each time it does, that lap's time is deleted (it
 * does not count as a best lap); the first few times are warnings, and every
 * one after adds a time penalty to the finishing time. Pure.
 */
export const LAPS = 3;
export const LIGHTS = 5;
/** Seconds between lights, and the shortest and longest hold before they go out. */
const LIGHT_GAP = 0.9;
const HOLD_MIN = 0.4;
const HOLD_MAX = 1.6;
/** Times a car may leave the track with only a warning, and the penalty for each time after, s. */
export const WARNINGS = 3;
export const PENALTY = 5;

export interface Runner {
  readonly id: number;
  /** Laps begun: 0 on the grid, 1 once across the line the first time. */
  readonly lap: number;
  /** The furthest lap begun: backing over the line and crossing again starts nothing new. */
  readonly reached: number;
  readonly s: number;
  /** Race time when its current lap began. */
  readonly lapStart: number;
  readonly lastLap: number | null;
  readonly bestLap: number | null;
  /** Finishing time with any penalty added. */
  readonly finished: number | null;
  /** Wholly beyond a white line now. */
  readonly wide: boolean;
  /** Times it has left the track. */
  readonly strikes: number;
  /** Nothing has left the track this lap. */
  readonly clean: boolean;
  /** The lap just finished had its time deleted. */
  readonly lastDeleted: boolean;
  /** Seconds to be added at the finish. */
  readonly penalty: number;
}

export interface Race {
  readonly phase: 'lights' | 'racing' | 'finished';
  /** Seconds since the first light came on. */
  readonly lightsTime: number;
  /** Seconds the lights stay lit after the fifth. */
  readonly hold: number;
  /** Seconds since the lights went out. */
  readonly time: number;
  readonly runners: readonly Runner[];
}

export function startRace(ids: readonly number[], gridS: (id: number) => number, random = Math.random): Race {
  return {
    phase: 'lights', lightsTime: 0, hold: HOLD_MIN + random() * (HOLD_MAX - HOLD_MIN), time: 0,
    runners: ids.map((id): Runner => ({
      id, lap: 0, reached: 0, s: gridS(id), lapStart: 0, lastLap: null, bestLap: null, finished: null,
      wide: false, strikes: 0, clean: true, lastDeleted: false, penalty: 0,
    })),
  };
}

/** How many red lights are on. */
export function lightsOn(race: Race): number {
  if (race.phase !== 'lights') return 0;
  return Math.min(LIGHTS, Math.floor(race.lightsTime / LIGHT_GAP) + 1);
}

/** Seconds since the green, negative before. */
export function sinceGo(race: Race): number {
  if (race.phase !== 'lights') return race.time;
  return race.lightsTime - (LIGHTS * LIGHT_GAP + race.hold);
}

/** Distance covered from the start line, for the running order. */
export const progress = (runner: Runner, length: number): number => runner.lap * length + runner.s - length;

function advance(runner: Runner, s: number, length: number, time: number): Runner {
  const forward = runner.s > length * 0.75 && s < length * 0.25;
  const back = runner.s < length * 0.25 && s > length * 0.75;
  if (back) return { ...runner, s, lap: runner.lap - 1 };
  if (!forward) return { ...runner, s };
  const lap = runner.lap + 1;
  if (runner.finished !== null || lap <= runner.reached) return { ...runner, s, lap };
  const lapTime = runner.lap >= 1 ? time - runner.lapStart : null;
  const counts = lapTime !== null && runner.clean;
  const bestLap = counts ? Math.min(runner.bestLap ?? Infinity, lapTime) : runner.bestLap;
  return {
    ...runner, s, lap, reached: lap, lapStart: time, lastLap: lapTime ?? runner.lastLap, bestLap,
    lastDeleted: lapTime !== null && !runner.clean, clean: true,
    finished: lap > LAPS ? time + runner.penalty : null,
  };
}

/** Counts a strike the moment a car leaves the track. */
function judge(runner: Runner, off: boolean): Runner {
  if (runner.finished !== null || runner.lap < 1) return { ...runner, wide: off };
  if (!off || runner.wide) return { ...runner, wide: off };
  const strikes = runner.strikes + 1;
  return {
    ...runner, wide: true, strikes, clean: false,
    penalty: runner.penalty + (strikes > WARNINGS ? PENALTY : 0),
  };
}

/**
 * Moves the race on by `dt` with each car's distance round the lap now; `off`
 * holds the cars wholly beyond a white line.
 */
export function stepRace(
  race: Race, dt: number, at: ReadonlyMap<number, number>, length: number, player: number,
  off: ReadonlySet<number> = new Set(),
): Race {
  if (!(dt > 0)) return race;
  if (race.phase === 'lights') {
    const lightsTime = race.lightsTime + dt;
    const next = { ...race, lightsTime };
    return sinceGo(next) >= 0 ? { ...next, phase: 'racing', time: sinceGo(next) } : next;
  }
  const time = race.time + dt;
  const runners = race.runners.map((r) => advance(judge(r, off.has(r.id)), at.get(r.id) ?? r.s, length, time));
  const home = runners.find((r) => r.id === player)?.finished !== null;
  return { ...race, time, runners, phase: home ? 'finished' : race.phase };
}

/** Ids in race order: those home by finishing time, then the rest by distance covered. */
export function order(race: Race, length: number): number[] {
  const home = race.runners.filter((r) => r.finished !== null).sort((a, b) => a.finished! - b.finished!);
  const rest = race.runners.filter((r) => r.finished === null)
    .sort((a, b) => progress(b, length) - progress(a, length));
  return [...home, ...rest].map((r) => r.id);
}
