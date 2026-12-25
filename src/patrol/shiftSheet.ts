/** The end of a shift: the grade, what each call earned and the best so far. */
import { loadProgress, saveProgress } from '../game/progress';
import { element } from '../ui/hud';
import { grade, type Result } from './shift';

const BEST = 'patrolShift';

export const bestShift = (): number => loadProgress().best[BEST] ?? 0;

export function createShiftSheet(again: () => void) {
  const sheet = element('shift-over');
  element('shift-again').addEventListener('click', again);

  const row = ({ name, outcome, lines, points }: Result): HTMLElement => {
    const item = document.createElement('li');
    const head = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = name;
    const total = document.createElement('span');
    total.textContent = outcome === 'caught' ? String(points) : points ? `Got away  ${points}` : 'Got away';
    head.append(label, total);
    item.append(head);
    if (lines.length) {
      const detail = document.createElement('p');
      detail.className = 'lines';
      detail.textContent = lines.map((line) => `${line.label} ${line.points < 0 ? '−' : ''}${Math.abs(line.points)}`).join(', ');
      item.append(detail);
    }
    if (outcome === 'escaped') item.className = 'lost';
    return item;
  };

  return {
    show(results: readonly Result[], worth: number): void {
      const points = results.reduce((sum, r) => sum + r.points, 0);
      const before = bestShift();
      const progress = loadProgress();
      if (points > before) saveProgress({ ...progress, best: { ...progress.best, [BEST]: points } });
      element('shift-grade').textContent = grade(points, worth, results.length);
      element('shift-points').textContent = `${points.toLocaleString('en-US')} points`;
      const caught = results.filter((r) => r.outcome === 'caught').length;
      element('shift-best').textContent = `${caught} of ${results.length} stopped. ${points > before
        ? before ? `New best, up from ${before.toLocaleString('en-US')}.` : 'Your first finished shift.'
        : `Your best is ${before.toLocaleString('en-US')}.`}`;
      element('shift-calls').replaceChildren(...results.map(row));
      sheet.hidden = false;
    },
    hide(): void { sheet.hidden = true; },
  };
}
