/**
 * Points, best figures and achievements, as a disclosure in the start screen
 * and the pause sheet. Drawn from the saved progress each time a menu opens.
 */
import { achievementList, bestFigures } from '../challenges/achievements';
import { nextPaintUnlock } from '../challenges/paints';
import type { Progress } from '../game/progress';

export const formatPoints = (points: number): string => Math.floor(points).toLocaleString('en-US');

/** "1,240 points. Next colour at 2,000." */
export function pointsLine(points: number): string {
  const next = nextPaintUnlock(points);
  const have = `${formatPoints(points)} ${Math.floor(points) === 1 ? 'point' : 'points'}.`;
  return next === null ? `${have} Every colour is open.` : `${have} Next colour at ${formatPoints(next)}.`;
}

/** How far towards a goal, as a percentage (goals mix counts, metres and radians). */
const progressText = (value: number, goal: number): string => {
  const fraction = Math.max(0, Math.min(1, goal > 0 ? value / goal : 0));
  return `${Math.round(fraction * 100)}%`;
};

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Fills `details` (a `<details>` with a `<summary>`) with the player's records. */
export function drawRecords(details: HTMLElement, progress: Progress, units: 'mph' | 'kmh'): void {
  const achievements = achievementList(progress);
  const earned = achievements.filter((a) => a.done).length;
  const summary = details.querySelector('summary') ?? details.appendChild(make('summary', ''));
  summary.textContent = `Points and records: ${formatPoints(progress.points)}`;

  const figures = make('dl', 'records-figures');
  for (const figure of bestFigures(progress, units)) {
    const row = make('div', '');
    row.append(make('dt', '', figure.label), make('dd', '', figure.value));
    figures.append(row);
  }

  const list = make('ul', 'records-achievements');
  for (const a of achievements) {
    const item = make('li', a.done ? 'done' : '');
    const name = make('strong', '', a.name);
    const state = make('span', 'records-state', a.done ? 'Done' : progressText(a.value, a.goal));
    item.append(name, state, make('span', 'records-description', a.description));
    list.append(item);
  }

  const body = make('div', 'records-body');
  body.append(
    make('p', 'help-note', pointsLine(progress.points)),
    figures,
    make('h3', 'records-heading', `Achievements, ${earned} of ${achievements.length}`),
    list,
  );
  details.querySelector('.records-body')?.remove();
  details.append(body);
}
