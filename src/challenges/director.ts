/**
 * Runs the rivals through a drive: one waits by the road, is raced or passed
 * by, and drives off. Also words what the race panel says.
 */
import type { GameEvent } from '../game/events';
import type { Vehicle } from '../traffic/sim/state';
import { distanceIn } from '../ui/hud';
import { RACE_LENGTH, beside, startRace, stepRace, type CancelReason, type Race, type RaceOutcome } from './race';
import { parkedRival, rivalSpot, rivalStep, type Quarry } from './rival';
import { RACE_POINTS } from './score';

/** A rival is put out this far ahead, and taken away this far behind or ahead. */
const APPEARS = 600;
const PASSED = 80;
const FORGOTTEN = 800;
/** The prompt to pull up starts this far short of it. */
const IN_SIGHT = 150;
/** A beaten or beating rival drives on at this speed until out of sight. */
const LEAVING_SPEED = 32;
const LEAVING_REACH = 400;
const LEAVING_SECONDS = 25;
const NOTICE_SECONDS = 4;
const GO_SECONDS = 1.2;
const FEET = 3.28084;
/** Closer to the finish than this, the distance left is counted in feet or metres. */
const FINAL_STRETCH = 300;

export interface DirectorFrame {
  readonly dt: number;
  /** The player's place on the road, speed and facing. */
  readonly s: number;
  readonly u: number;
  readonly speed: number;
  readonly forward: boolean;
  readonly selfDriving: boolean;
  readonly busted: boolean;
  /** Traffic the rival must drive round. */
  readonly around: readonly Vehicle[];
}

interface Notice {
  readonly outcome: RaceOutcome;
  readonly reason?: CancelReason;
  readonly left: number;
}

export interface Director {
  readonly rival: Vehicle | null;
  readonly race: Race | null;
  /** Whether the player is coming up to a waiting rival, or stopped beside it. */
  readonly prompt: 'ahead' | 'beside' | null;
  readonly notice: Notice | null;
  /** The player's distance down the road at the last step. */
  readonly playerS: number;
  step(frame: DirectorFrame): readonly GameEvent[];
  /** Enter was pressed. */
  interact(): void;
  /** Contact has moved the rival. */
  bump(rival: Vehicle): void;
}

export function createDirector(): Director {
  let rival: Vehicle | null = null;
  let spot = 0;
  let leaving: number | null = null;
  let race: Race | null = null;
  let prompt: Director['prompt'] = null;
  let notice: Notice | null = null;
  let playerS = 0;
  let pressed = false;
  const spent = new Set<number>();

  const putOut = (s: number): void => {
    let n = 0;
    while (rivalSpot(n) < s - PASSED / 2 || spent.has(n)) n++;
    if (rivalSpot(n) - s > APPEARS) return;
    spot = n;
    leaving = null;
    rival = parkedRival(rivalSpot(n));
  };

  const idle = (frame: DirectorFrame, quarry: Quarry): void => {
    if (!rival) putOut(frame.s);
    else if (leaving !== null) {
      rival = rivalStep(rival, quarry, frame.around, frame.dt, LEAVING_SPEED);
      leaving += frame.dt;
      if (Math.abs(rival.s - frame.s) > LEAVING_REACH || leaving > LEAVING_SECONDS) rival = null;
    } else if (rival.s - frame.s < -PASSED || rival.s - frame.s > FORGOTTEN) rival = null;
    prompt = null;
    if (!rival || leaving !== null || frame.selfDriving) return;
    if (beside(frame, rival)) prompt = 'beside';
    else if (rival.s - frame.s > 0 && rival.s - frame.s < IN_SIGHT) prompt = 'ahead';
    if (pressed && prompt === 'beside') {
      race = startRace(frame.s, rival.s);
      notice = null;
      prompt = null;
    }
  };

  const run = (frame: DirectorFrame, quarry: Quarry, current: Race, other: Vehicle): readonly GameEvent[] => {
    const moved = current.phase === 'racing' ? rivalStep(other, quarry, frame.around, frame.dt) : other;
    const { race: next, outcome, reason } = stepRace(current, {
      dt: frame.dt, playerS: frame.s, rivalS: moved.s, busted: frame.busted, selfDriving: frame.selfDriving,
    });
    rival = moved;
    race = next;
    if (!outcome) return [];
    notice = { outcome, reason, left: NOTICE_SECONDS };
    if (current.phase === 'countdown') {
      // Never started: it goes back to waiting where it was.
      rival = parkedRival(rivalSpot(spot));
    } else {
      spent.add(spot);
      leaving = 0;
    }
    return [{ type: 'race', outcome }];
  };

  return {
    get rival() { return rival; },
    get race() { return race; },
    get prompt() { return prompt; },
    get notice() { return notice; },
    get playerS() { return playerS; },
    interact() {
      pressed = true;
    },
    bump(moved) {
      // Only a racing rival drives on from a knock; parked (or counting down) it is pushed
      // where the contact put it and stays at rest, hazards on, as traffic and the autopilot expect.
      const driving = race?.phase === 'racing' || leaving !== null;
      rival = driving ? moved : { ...moved, v: 0, vu: 0, yawRate: 0 };
    },
    step(frame) {
      if (!(frame.dt > 0)) {
        pressed = false;
        return [];
      }
      playerS = frame.s;
      if (notice) notice = notice.left > frame.dt ? { ...notice, left: notice.left - frame.dt } : null;
      const quarry: Quarry = { s: frame.s, u: frame.u, v: frame.forward ? frame.speed : -frame.speed };
      let events: readonly GameEvent[] = [];
      if (race && rival) events = run(frame, quarry, race, rival);
      else idle(frame, quarry);
      pressed = false;
      return events;
    },
  };
}

export interface Panel {
  readonly title: string;
  readonly detail: string;
  /** The countdown, drawn large. */
  readonly big: boolean;
}

const REASONS: Record<CancelReason, string> = {
  busted: 'You were busted', reversed: 'You turned back', jumped: 'You moved off early', autopilot: 'The car took the wheel',
};

const RESULTS = { won: 'You won', lost: 'The rival won', cancelled: 'Race cancelled' } as const;

/** A gap between the two cars, to the nearest 10 ft or whole metre. */
const gapText = (metres: number, units: 'mph' | 'kmh'): string =>
  units === 'kmh' ? `${Math.round(metres)} m` : `${(Math.round((metres * FEET) / 10) * 10).toLocaleString('en-US')} ft`;

/** What the race panel shows now, or null for nothing. */
export function panelFor(
  { race, rival, prompt, notice, playerS }: Director, units: 'mph' | 'kmh',
): Panel | null {
  const length = units === 'mph' ? 'mi' : 'km';
  const say = (title: string, detail = '', big = false): Panel => ({ title, detail, big });
  if (race && rival) {
    if (race.phase === 'countdown') return say(String(Math.ceil(race.count - 1e-6)), 'Hold still', true);
    if (race.time < GO_SECONDS) return say('Go', '', true);
    const lead = playerS - rival.s;
    const standing = Math.abs(lead) < 2 ? 'Level with the rival'
      : lead > 0 ? `You lead by ${gapText(lead, units)}` : `Rival leads by ${gapText(-lead, units)}`;
    const left = Math.max(0, race.finish - playerS);
    const toGo = left < FINAL_STRETCH ? gapText(left, units) : `${distanceIn(units, left)} ${length}`;
    return say(`${toGo} to go`, standing);
  }
  if (notice) {
    const detail = notice.reason ? REASONS[notice.reason]
      : notice.outcome === 'won' ? `${RACE_POINTS.toLocaleString('en-US')} points` : 'Find the next one up the road';
    return say(RESULTS[notice.outcome], detail);
  }
  if (prompt === 'beside') {
    return say('Press Enter or B to race', `${distanceIn(units, RACE_LENGTH)} ${length} sprint for ${RACE_POINTS.toLocaleString('en-US')} points`);
  }
  return prompt === 'ahead' ? say('Rival ahead', 'Pull up alongside and stop') : null;
}
