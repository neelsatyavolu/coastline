/** The race prompt, countdown, progress and result, at the head of the challenge column. */
import type { Panel } from './director';
import { challengeColumn } from './popups';

export interface RacePanel {
  show(panel: Panel | null): void;
}

export function createRacePanel(parent: HTMLElement): RacePanel {
  const root = challengeColumn(parent).appendChild(document.createElement('div'));
  root.className = 'race-panel';
  root.setAttribute('role', 'status');
  root.hidden = true;
  const title = root.appendChild(document.createElement('strong'));
  const detail = root.appendChild(document.createElement('span'));
  let shown = '';

  return {
    show(panel) {
      const key = panel ? JSON.stringify(panel) : '';
      if (key === shown) return;
      shown = key;
      root.hidden = !panel;
      if (!panel) return;
      root.classList.toggle('big', panel.big);
      title.textContent = panel.title;
      detail.textContent = panel.detail;
    },
  };
}
