/** The end of a shift: the grade, what each call earned and the best so far. */
import { loadProgress, saveProgress } from '../game/progress';
import { element } from '../ui/hud';
import { rankAt, type Rank } from './career';
import { earnedNow, type Commendation } from './commendations';
import { grade, type Result } from './shift';

const BEST = 'patrolShift';
const CAREER = 'patrolCareer';

export const bestShift = (): number => loadProgress().best[BEST] ?? 0;
export const rank = (): Rank => rankAt(loadProgress().best[CAREER] ?? 0);

/** What is left to the next rank, in words. */
export const toNext = ({ next }: Rank): string => (next ? `${next.points.toLocaleString('en-US')} points to ${next.name}` : 'the top rank');

export function createShiftSheet(again: () => void) {
  const sheet = element('shift-over');
  element('shift-again').addEventListener('click', again);

  const row = ({ name, outcome, lines, points }: Result): HTMLElement => {
    const item = document.createElement('li');
    const head = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = name;
    const total = document.createElement('span');
    total.textContent = outcome === 'caught' ? points.toLocaleString('en-US') : points ? `Got away  ${points}` : 'Got away';
    head.append(label, total);
    item.append(head);
    if (lines.length) {
      const detail = document.createElement('p');
      detail.className = 'lines';
      // Each label stays on one line with its points.
      detail.textContent = lines.map((line) => `${line.label} ${line.points < 0 ? '−' : ''}${Math.abs(line.points)}`.replaceAll(' ', '\u00a0')).join(', ');
      item.append(detail);
    }
    if (outcome === 'escaped') item.className = 'lost';
    return item;
  };

  const commended = (earned: readonly Commendation[]): HTMLElement => {
    const item = document.createElement('li');
    item.className = 'commended';
    const title = document.createElement('p');
    title.append(Object.assign(document.createElement('strong'), { textContent: earned.length === 1 ? 'Commendation' : `${earned.length} commendations` }));
    const names = document.createElement('p');
    names.className = 'lines';
    names.textContent = earned.length === 1 ? `${earned[0]!.name}. ${earned[0]!.description}.` : earned.map((c) => c.name).join(', ');
    item.append(title, names);
    return item;
  };

  return {
    show(results: readonly Result[], worth: number): void {
      const points = results.reduce((sum, r) => sum + r.points, 0);
      const before = bestShift();
      const progress = loadProgress();
      const was = rank();
      const mark = grade(points, worth, results.length);
      const earned = earnedNow(results, mark, progress.achievements);
      saveProgress({ ...progress, achievements: [...progress.achievements, ...earned.map((c) => c.id)], best: {
        ...progress.best, [BEST]: Math.max(points, before), [CAREER]: (progress.best[CAREER] ?? 0) + points,
      } });
      const now = rank();
      element('shift-title').textContent = now.level > was.level ? `Promoted to ${now.name}` : 'Shift over';
      element('shift-rank').textContent = now.level > was.level
        ? `Suspects will be faster and tougher from here. ${toNext(now)}.` : `${now.name}, ${toNext(now)}.`;
      element('shift-grade').textContent = mark;
      element('shift-points').textContent = `${points.toLocaleString('en-US')} points`;
      const caught = results.filter((r) => r.outcome === 'caught').length;
      element('shift-best').textContent = `${caught} of ${results.length} stopped. ${points > before
        ? before ? `New best, up from ${before.toLocaleString('en-US')}.` : 'Your first finished shift.'
        : `Your best is ${before.toLocaleString('en-US')}.`}`;
      element('shift-calls').replaceChildren(...(earned.length ? [commended(earned)] : []), ...results.map(row));
      sheet.hidden = false;
    },
    hide(): void { sheet.hidden = true; },
  };
}
