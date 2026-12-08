/** The race panel at the head of the challenge column: lights, place, time and the results. */
import { challengeColumn } from '../challenges/popups';

export interface RaceView {
  readonly title: string;
  readonly detail: string;
  /** The lights and "Go", drawn large. */
  readonly big: boolean;
  /** The finishing order, once the player is home. */
  readonly rows: readonly ResultRow[];
}

export interface ResultRow {
  readonly name: string;
  /** The finishing time, or empty while still racing. */
  readonly time: string;
  readonly you: boolean;
}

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
      root.classList.toggle('lights', view.title.includes('●'));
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
