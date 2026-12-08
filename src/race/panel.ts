/** The race panel at the head of the challenge column: lights, place, time and the results. */
import { challengeColumn } from '../challenges/popups';
import type { RaceView } from './text';

export interface RacePanel {
  show(view: RaceView | null): void;
}

export function createRacePanel(parent: HTMLElement): RacePanel {
  const root = challengeColumn(parent).appendChild(document.createElement('div'));
  root.className = 'race-panel grand';
  root.setAttribute('role', 'status');
  root.hidden = true;
  const title = root.appendChild(document.createElement('strong'));
  const detail = root.appendChild(document.createElement('span'));
  const list = root.appendChild(document.createElement('ol'));
  list.className = 'race-results';
  let shown = '';

  return {
    show(view) {
      const key = view ? JSON.stringify(view) : '';
      if (key === shown) return;
      shown = key;
      root.hidden = !view;
      if (!view) return;
      root.classList.toggle('big', view.big);
      title.textContent = view.title;
      detail.textContent = view.detail;
      list.replaceChildren(...view.rows.map((row) => {
        const item = document.createElement('li');
        item.classList.toggle('you', row.you);
        item.append(document.createElement('b'), document.createElement('em'));
        item.firstChild!.textContent = row.name;
        item.lastChild!.textContent = row.time || 'racing';
        return item;
      }));
    },
  };
}
