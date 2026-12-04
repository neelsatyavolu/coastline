import { describe, expect, it } from 'vitest';
import { createEventBus, type GameEvent } from '../src/game/events';
import { createSimulation } from '../src/game/simulation';
import {
  MAX_STEP, NO_PURSUIT, escapeTime, responseFor, stepPursuit, type Pursuit, type Sighting,
} from '../src/police/pursuit';

const DT = 0.1;
/** Police close by but not on top of the player, who is moving. */
const NEAR: Sighting = { nearest: 60, speed: 30, boxed: false };
const LOST: Sighting = { nearest: 400, speed: 30, boxed: false };
const PINNED: Sighting = { nearest: 5, speed: 0, boxed: true };

const traffic = (speed = 8): GameEvent => ({ type: 'crash', target: 'traffic', speed, id: 1 });
const police = (speed = 10): GameEvent => ({ type: 'crash', target: 'police', speed, id: 2 });
const jumped: GameEvent = { type: 'crash', target: 'person', speed: 0 };

const chase = (level: Pursuit['level'], over: Partial<Pursuit> = {}): Pursuit =>
  ({ ...NO_PURSUIT, level, state: 'chased', ...over });

/** One step in which `happened` arrives. */
const hit = (p: Pursuit, ...happened: GameEvent[]) => stepPursuit(p, happened, NEAR, DT);

/** `seconds` of steady play, collecting everything sent. */
const run = (from: Pursuit, seconds: number, seen: Sighting, dt = DT) => {
  let pursuit = from;
  const events: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    const next = stepPursuit(pursuit, [], seen, dt);
    pursuit = next.pursuit;
    events.push(...next.events);
  }
  return { pursuit, events };
};

describe('strikes', () => {
  it('stays free on two strikes and starts a chase on the third', () => {
    const two = hit(hit(NO_PURSUIT, traffic()).pursuit, traffic());
    expect(two.pursuit).toMatchObject({ level: 0, state: 'free' });
    expect(two.events).toEqual([]);
    const three = hit(two.pursuit, traffic());
    expect(three.pursuit).toMatchObject({ level: 1, state: 'chased', strikes: [] });
    expect(three.events).toEqual([{ type: 'wanted', level: 1 }]);
  });

  it('counts three that arrive in one frame', () => {
    const { pursuit, events } = hit(NO_PURSUIT, traffic(), traffic(), traffic());
    expect(pursuit.level).toBe(1);
    expect(events).toEqual([{ type: 'wanted', level: 1 }]);
  });

  it('takes traffic from 6 m/s and any person forced to jump, and nothing else', () => {
    const harmless: GameEvent[] = [
      traffic(5.99), police(7.99),
      { type: 'crash', target: 'barrier', speed: 30 },
      { type: 'nearMiss', speed: 40, gap: 0.2 },
    ];
    expect(hit(NO_PURSUIT, ...harmless, ...harmless).pursuit).toEqual(NO_PURSUIT);
    expect(hit(NO_PURSUIT, traffic(6), jumped, jumped).pursuit.level).toBe(1);
  });

  it('never adds up strikes 61 s apart', () => {
    let pursuit = NO_PURSUIT;
    for (let i = 0; i < 5; i++) {
      pursuit = hit(pursuit, traffic()).pursuit;
      pursuit = run(pursuit, 61 - DT, NEAR).pursuit;
    }
    expect(pursuit.level).toBe(0);
    expect(pursuit.strikes.length).toBeLessThanOrEqual(1);
  });

  it('adds up three within 60 s', () => {
    let pursuit = hit(NO_PURSUIT, traffic()).pursuit;
    pursuit = run(pursuit, 30, NEAR).pursuit;
    pursuit = hit(pursuit, traffic()).pursuit;
    pursuit = run(pursuit, 30 - 2 * DT, NEAR).pursuit;
    expect(hit(pursuit, traffic()).pursuit.level).toBe(1);
  });

  it('does not age strikes while paused', () => {
    const two = hit(NO_PURSUIT, traffic(), traffic()).pursuit;
    expect(stepPursuit(two, [], NEAR, 0).pursuit).toBe(two);
  });
});

describe('levels', () => {
  it('adds one for each two further strikes, however far apart', () => {
    const one = hit(chase(1), traffic());
    expect(one.pursuit.level).toBe(1);
    expect(one.events).toEqual([]);
    const later = run(one.pursuit, 40, NEAR).pursuit;
    const two = hit(later, jumped);
    expect(two.pursuit.level).toBe(2);
    expect(two.events).toEqual([{ type: 'wanted', level: 2 }]);
  });

  it('adds one for a police crash at 8 m/s or more, keeping the strikes pending', () => {
    expect(hit(chase(2), police(7.9)).pursuit.level).toBe(2);
    const rammed = hit(chase(2, { strikes: [1] }), police(8));
    expect(rammed.pursuit.level).toBe(3);
    expect(rammed.events).toEqual([{ type: 'wanted', level: 3 }]);
    expect(hit(rammed.pursuit, traffic()).pursuit.level).toBe(4);
  });

  it('starts a chase from one police crash, dropping the strikes before it', () => {
    const rammed = hit(hit(NO_PURSUIT, traffic(), traffic()).pursuit, police());
    expect(rammed.pursuit).toMatchObject({ level: 1, strikes: [] });
  });

  it('sends one wanted event for a frame that climbs two levels', () => {
    expect(hit(chase(1), police(), police()).events).toEqual([{ type: 'wanted', level: 3 }]);
  });

  it('stops at 5 and says nothing more', () => {
    const top = hit(chase(4), police(), police(), police());
    expect(top.pursuit.level).toBe(5);
    const more = hit(top.pursuit, police(), traffic(), traffic(), traffic());
    expect(more.pursuit.level).toBe(5);
    expect(more.pursuit.strikes.length).toBeLessThanOrEqual(1);
    expect(more.events).toEqual([]);
  });
});

describe('PIT', () => {
  const pit: GameEvent = { type: 'pit', target: 'police', id: 1 };

  it('counts as one strike, police or traffic', () => {
    const car: GameEvent = { type: 'pit', target: 'traffic', id: 2 };
    expect(hit(NO_PURSUIT, pit, car).pursuit.level).toBe(0);
    expect(hit(NO_PURSUIT, pit, car, car).pursuit.level).toBe(1);
    expect(hit(chase(2), pit).pursuit.level).toBe(2);
    expect(hit(chase(2), pit, pit).pursuit.level).toBe(3);
  });
});

describe('staying on the run', () => {
  it('adds a level for each 60 s chased, and says so', () => {
    const almost = run(chase(1), 59.9, NEAR);
    expect(almost.pursuit.level).toBe(1);
    const risen = run(almost.pursuit, 0.2, NEAR);
    expect(risen.pursuit.level).toBe(2);
    expect(risen.events).toEqual([{ type: 'wanted', level: 2 }]);
    expect(run(chase(1), 245, NEAR).pursuit.level).toBe(5);
  });

  it('does not count time out of sight, and starts again after any rise', () => {
    const half = run(chase(1), 50, NEAR).pursuit;
    expect(run(half, 15, LOST).pursuit.since).toBeCloseTo(50, 5);
    expect(hit(half, police()).pursuit).toMatchObject({ level: 2 });
    expect(hit(half, police()).pursuit.since).toBeLessThan(1);
  });
});

describe('escape', () => {
  it('takes 12 + 4 per level seconds out of sight', () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      expect(escapeTime(level)).toBe(12 + 4 * level);
      const almost = run(chase(level), escapeTime(level) - DT, LOST);
      expect(almost.pursuit).toMatchObject({ level, state: 'cooling' });
      expect(almost.events).toEqual([]);
      expect(run(almost.pursuit, DT, LOST).pursuit).toEqual(NO_PURSUIT);
    }
  });

  it('escapes level 1 at 16 s and not at 15.9, reporting the whole chase', () => {
    const seen = run(chase(1), 20, NEAR).pursuit;
    const almost = run(seen, 15.9, LOST);
    expect(almost.pursuit.level).toBe(1);
    const free = run(almost.pursuit, 0.1, LOST);
    expect(free.pursuit.state).toBe('free');
    expect(free.events).toHaveLength(1);
    expect(free.events[0]).toMatchObject({ type: 'escaped', level: 1 });
    expect((free.events[0] as { seconds: number }).seconds).toBeCloseTo(36, 5);
  });

  it('starts over if the police get back within 350 m', () => {
    const cooling = run(chase(1), 15, LOST).pursuit;
    const found = stepPursuit(cooling, [], { nearest: 350, speed: 30, boxed: false }, DT).pursuit;
    expect(found).toMatchObject({ state: 'chased', unseen: 0 });
    expect(run(found, 15.9, LOST).pursuit.level).toBe(1);
  });

  it('counts no police at all as out of sight', () => {
    expect(run(chase(1), 16, { nearest: null, speed: 30, boxed: false }).pursuit.state).toBe('free');
  });

  it('keeps the countdown through a strike while cooling', () => {
    const cooling = run(chase(1), 10, LOST).pursuit;
    const struck = stepPursuit(cooling, [traffic()], LOST, DT).pursuit;
    expect(struck).toMatchObject({ level: 1, state: 'cooling' });
    expect(struck.unseen).toBeCloseTo(10.1, 5);
  });

  it('needs the longer time once a strike while cooling raises the level', () => {
    const cooling = run(chase(1, { strikes: [0] }), 15.9, LOST).pursuit;
    const raised = stepPursuit(cooling, [traffic()], LOST, DT);
    expect(raised.pursuit).toMatchObject({ level: 2, state: 'cooling' });
    expect(raised.events).toEqual([{ type: 'wanted', level: 2 }]);
    expect(run(raised.pursuit, 3.9, LOST).pursuit.level).toBe(2);
    expect(run(raised.pursuit, 4, LOST).pursuit.state).toBe('free');
  });

  it('forgets everything, so the next chase needs three strikes again', () => {
    const free = run(chase(1, { strikes: [0] }), 16, LOST).pursuit;
    expect(hit(free, traffic(), traffic()).pursuit.level).toBe(0);
  });
});

describe('busted', () => {
  it('comes after 3 s pinned, once', () => {
    const almost = run(chase(2), 2.9, PINNED);
    expect(almost.pursuit.state).toBe('chased');
    const caught = run(almost.pursuit, 0.1, PINNED);
    expect(caught.pursuit).toMatchObject({ level: 2, state: 'busted' });
    expect(caught.events).toEqual([{ type: 'busted' }]);
  });

  it('needs to be boxed in and under 4 m/s: police close by are not enough', () => {
    expect(run(chase(1), 10, { nearest: 3, speed: 0, boxed: false }).pursuit.state).toBe('chased');
    expect(run(chase(1), 10, { nearest: 5, speed: 4, boxed: true }).pursuit.state).toBe('chased');
    expect(run(chase(1), 3, { nearest: 5, speed: 3.9, boxed: true }).pursuit.state).toBe('busted');
  });

  it('takes twice as long with three sides shut as with all four', () => {
    const hemmed: Sighting = { nearest: 5, speed: 0, boxed: false, hemmed: true };
    expect(run(chase(1), 5.5, hemmed).pursuit.state).toBe('chased');
    expect(run(chase(1), 6.1, hemmed).pursuit.state).toBe('busted');
    expect(run(chase(1), 10, { ...hemmed, speed: 4 }).pursuit.state).toBe('chased');
  });

  it('drains twice as fast as it fills once a way out opens', () => {
    const held = run(chase(1), 2, PINNED).pursuit;
    const jostled = run(held, 0.2, NEAR).pursuit;
    expect(jostled.pinned).toBeCloseTo(1.6, 5);
    expect(run(jostled, 1.4, PINNED).pursuit.state).toBe('busted');
    expect(run(held, 1.1, NEAR).pursuit.pinned).toBe(0);
  });

  it('cannot happen without a chase', () => {
    expect(run(NO_PURSUIT, 10, PINNED)).toEqual({ pursuit: NO_PURSUIT, events: [] });
  });

  it('holds still afterwards, whatever happens, until the caller starts over', () => {
    const busted = run(chase(1), 3, PINNED).pursuit;
    for (const seen of [PINNED, NEAR, LOST]) {
      const later = stepPursuit(busted, [police(), traffic(), traffic()], seen, DT);
      expect(later.pursuit).toBe(busted);
      expect(later.events).toEqual([]);
    }
    expect(run(busted, 60, LOST).pursuit).toBe(busted);
  });
});

describe('time', () => {
  it('changes nothing on a paused frame', () => {
    for (const p of [NO_PURSUIT, chase(1, { unseen: 15.99 }), chase(3, { pinned: 2.99 })]) {
      for (const seen of [PINNED, LOST]) {
        const same = stepPursuit(p, [], seen, 0);
        expect(same.pursuit).toEqual(p);
        expect(same.events).toEqual([]);
      }
    }
  });

  it('ignores a negative or invalid dt', () => {
    const p = chase(1, { unseen: 4 });
    for (const dt of [-1, NaN]) expect(stepPursuit(p, [], LOST, dt).pursuit).toBe(p);
  });

  it('neither frees nor busts the player after a hidden tab', () => {
    for (const dt of [3600, Infinity]) {
      const gone = stepPursuit(chase(1), [], LOST, dt);
      expect(gone.pursuit.unseen).toBe(MAX_STEP);
      expect(gone.events).toEqual([]);
      const held = stepPursuit(chase(1), [], PINNED, dt);
      expect(held.pursuit.pinned).toBe(MAX_STEP);
      expect(held.events).toEqual([]);
    }
  });

  it('does not expire strikes over one huge step', () => {
    const two = hit(NO_PURSUIT, traffic(), traffic()).pursuit;
    const back = stepPursuit(two, [], NEAR, 3600).pursuit;
    expect(hit(back, traffic()).pursuit.level).toBe(1);
  });

  it('runs the same at 120 fps', () => {
    expect(run(chase(1), 15.9, LOST, 1 / 120).pursuit.level).toBe(1);
    expect(run(chase(1), 16, LOST, 1 / 120).pursuit.state).toBe('free');
    expect(run(chase(1), 3, PINNED, 1 / 120).pursuit.state).toBe('busted');
  });
});

describe('resetting the car', () => {
  it('leaves the level as it was', () => {
    const bus = createEventBus();
    const simulation = createSimulation(500, [], bus);
    simulation.reset();
    const after = stepPursuit(chase(3), bus.drain(), { nearest: 60, speed: 0, boxed: false }, DT);
    expect(after.pursuit.level).toBe(3);
    expect(after.events).toEqual([]);
  });
});

describe('what the police send', () => {
  it('grows with the level', () => {
    expect([0, 1, 2, 3, 4, 5].map((level) => responseFor(level as Pursuit['level']))).toEqual([
      { cars: 0, roadblocks: false, spikes: false, helicopter: false },
      { cars: 4, roadblocks: false, spikes: false, helicopter: false },
      { cars: 5, roadblocks: false, spikes: false, helicopter: false },
      { cars: 6, roadblocks: true, spikes: false, helicopter: false },
      { cars: 8, roadblocks: true, spikes: true, helicopter: false },
      { cars: 10, roadblocks: true, spikes: true, helicopter: true },
    ]);
  });
});

describe('purity', () => {
  it('never changes what it is given', () => {
    const p = Object.freeze(chase(1, { strikes: Object.freeze([4]) }));
    expect(() => stepPursuit(p, [traffic()], NEAR, DT)).not.toThrow();
    expect(p.strikes).toEqual([4]);
  });
});
