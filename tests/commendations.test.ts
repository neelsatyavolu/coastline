import { expect, it } from 'vitest';
import { OFFENDERS } from '../src/patrol/calls';
import { commendationList, earnedNow } from '../src/patrol/commendations';
import { NO_TALLY, settle, type Outcome, type Tally } from '../src/patrol/shift';

const call = (tally: Partial<Tally> = {}, outcome: Outcome = 'caught', name = 'Van') => settle(name, 500, outcome, { ...NO_TALLY, seconds: 60, ...tally });
const names = (...args: Parameters<typeof earnedNow>) => earnedNow(...args).map((c) => c.name);

it('gives a careless shift nothing', () => {
  const poor = call({ crashes: 2, property: 4 }, 'escaped');
  expect(names([poor, poor, poor, poor, call({ crashes: 1 })], 'D', [])).toEqual([]);
});

it('marks what was done, each once', () => {
  const messy = { crashes: 1 };
  const shift = [call({ ...messy, pits: 3, seconds: 11 }), call({ ...messy, pits: 2 }), call(messy), call(messy), call({ ...messy, cruisers: 1 })];
  expect(names(shift, 'B', [])).toEqual(['Full house', 'Fast work', 'Spin doctor']);
  expect(names(shift, 'B', ['patrol-sweep', 'patrol-fast'])).toEqual(['Spin doctor']);
});

it('knows the two big cars by the names dispatch gives them', () => {
  for (const [id, name] of [['hypercar', 'The big one'], ['heist', 'Back to the showroom']] as const) {
    const car = OFFENDERS.find((o) => o.id === id)!.name;
    expect(names([call({ crashes: 1 }, 'caught', car), call({ crashes: 1 }, 'escaped')], 'C', [])).toEqual([name]);
    expect(names([call({ crashes: 1 }, 'escaped', car)], 'C', [])).toEqual([]);
  }
});

it('lists them all with those earned marked', () => {
  const list = commendationList(['patrol-top']);
  expect(list).toHaveLength(10);
  expect(new Set(list.map((c) => c.id)).size).toBe(10);
  expect(list.filter((c) => c.done).map((c) => c.id)).toEqual(['patrol-top']);
});
