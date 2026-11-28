/**
 * The rules of a sprint against a rival: pull up beside it, count down, and be
 * first to the gate RACE_LENGTH on. Pure; the caller keeps the `Race`.
 */
export const RACE_LENGTH = 3000;
export const COUNTDOWN = 3;
/** Going back this far from the furthest point reached gives the race up, m. */
export const REVERSE_LIMIT = 200;
/** How near, how far to the side and how slow counts as stopped beside it. */
const BESIDE_ALONG = 8;
const BESIDE_ACROSS = 5.5;
const STOPPED = 1.5;
/** Moving this far before the off is a jumped start, m. */
const JUMP = 3;
/** Allows for rounding when many small steps add up to a limit. */
const SLACK = 1e-6;

export interface Race {
  readonly phase: 'countdown' | 'racing';
  /** Where the player was standing at the start. */
  readonly from: number;
  /** Distance of the finish gate. */
  readonly finish: number;
  /** Seconds left before the off. */
  readonly count: number;
  /** The furthest the player has got. */
  readonly furthest: number;
  /** Seconds since the off. */
  readonly time: number;
}

export type RaceOutcome = 'won' | 'lost' | 'cancelled';
export type CancelReason = 'busted' | 'reversed' | 'jumped' | 'autopilot';

export interface RaceInput {
  readonly dt: number;
  readonly playerS: number;
  readonly rivalS: number;
  /** The player was busted in this frame. */
  readonly busted: boolean;
  readonly selfDriving: boolean;
}

export interface RaceStep {
  /** Null once it is over. */
  readonly race: Race | null;
  readonly outcome?: RaceOutcome;
  readonly reason?: CancelReason;
}

export const beside = (
  player: { s: number; u: number; speed: number; forward: boolean }, rival: { s: number; u: number },
): boolean => player.forward && player.speed < STOPPED
  && Math.abs(player.s - rival.s) <= BESIDE_ALONG && Math.abs(player.u - rival.u) <= BESIDE_ACROSS;

export const startRace = (playerS: number, rivalS: number): Race => ({
  phase: 'countdown', from: playerS, finish: rivalS + RACE_LENGTH, count: COUNTDOWN, furthest: playerS, time: 0,
});

const cancel = (reason: CancelReason): RaceStep => ({ race: null, outcome: 'cancelled', reason });

export function stepRace(race: Race, { dt, playerS, rivalS, busted, selfDriving }: RaceInput): RaceStep {
  if (!(dt > 0)) return { race };
  if (busted) return cancel('busted');
  if (selfDriving) return cancel('autopilot');
  if (race.phase === 'countdown') {
    if (Math.abs(playerS - race.from) > JUMP) return cancel('jumped');
    const count = race.count - dt;
    return { race: count > SLACK ? { ...race, count } : { ...race, phase: 'racing', count: 0 } };
  }
  const furthest = Math.max(race.furthest, playerS);
  if (furthest - playerS >= REVERSE_LIMIT) return cancel('reversed');
  const home = playerS >= race.finish;
  // A dead heat goes to whoever is further across the line.
  if (home && playerS >= rivalS) return { race: null, outcome: 'won' };
  if (rivalS >= race.finish) return { race: null, outcome: 'lost' };
  if (home) return { race: null, outcome: 'won' };
  return { race: { ...race, furthest, time: race.time + dt } };
}
