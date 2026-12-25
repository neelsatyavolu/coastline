/** Feats worth a mention at the end of a shift, each earned once. Pure. */
import { OFFENDERS, type Offender } from './calls';
import type { Grade, Result } from './shift';

export interface Commendation {
  /** As saved with the player's progress. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

type Feat = Omit<Commendation, 'id'> & { readonly id: string; readonly done: (results: readonly Result[], grade: Grade) => boolean };

const caught = (results: readonly Result[]) => results.filter((r) => r.outcome === 'caught');
const stopped = (id: Offender['id']) => {
  const { name } = OFFENDERS.find((o) => o.id === id)!;
  return (results: readonly Result[]) => caught(results).some((r) => r.name === name);
};
const total = (results: readonly Result[], what: 'pits' | 'nearMisses') => results.reduce((sum, r) => sum + r.tally[what], 0);

const FEATS: readonly Feat[] = [
  { id: 'patrol-sweep', name: 'Full house', description: 'Stop all five suspects and finish with a B or better', done: (r, grade) => caught(r).length === r.length && /^[AB]/.test(grade) },
  { id: 'patrol-fast', name: 'Fast work', description: 'Stop a suspect within 12 seconds', done: (r) => caught(r).some((c) => c.tally.seconds <= 12) },
  { id: 'patrol-pits', name: 'Spin doctor', description: 'Land five PITs in one shift', done: (r) => total(r, 'pits') >= 5 },
  { id: 'patrol-gear', name: 'Called it in', description: 'Use spikes or a roadblock in every arrest of a full shift', done: (r) => caught(r).filter((c) => c.tally.gear).length === r.length },
  { id: 'patrol-close', name: 'Needle and thread', description: 'Forty near misses in one shift', done: (r) => total(r, 'nearMisses') >= 40 },
  {
    id: 'patrol-clean', name: 'Not a scratch', description: 'Make three arrests in one shift without hitting another driver, breaking anything or scaring anyone',
    done: (r) => caught(r).filter(({ tally: t }) => !t.crashes && !t.property && !t.scares).length >= 3,
  },
  { id: 'patrol-jesko', name: 'The big one', description: 'Stop the stolen Jesko', done: stopped('hypercar') },
  { id: 'patrol-heist', name: 'Back to the showroom', description: 'Stop the McLaren from the dealership', done: stopped('heist') },
  { id: 'patrol-same-car', name: 'Brought it home', description: 'Stop all five without needing a fresh cruiser', done: (r) => caught(r).length === r.length && r.every((c) => !c.tally.cruisers) },
  { id: 'patrol-top', name: 'Officer of the month', description: 'Finish a shift with an A+', done: (_, grade) => grade === 'A+' },
];

/** The ones this shift earned that `had` does not list. */
export const earnedNow = (results: readonly Result[], grade: Grade, had: readonly string[]): readonly Commendation[] =>
  FEATS.filter((f) => !had.includes(f.id) && f.done(results, grade));

export const commendationList = (had: readonly string[]): readonly (Commendation & { readonly done: boolean })[] =>
  FEATS.map(({ id, name, description }) => ({ id, name, description, done: had.includes(id) }));
