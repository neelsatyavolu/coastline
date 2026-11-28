/**
 * The short messages for awards and achievements, and the column under the
 * mirror that holds them (and the race panel), clear of the dials.
 */
export interface Popup {
  readonly kind: 'points' | 'achievement' | 'note';
  readonly title: string;
  readonly detail: string;
  /** Seconds of play left on screen. */
  readonly left: number;
}

const PLAIN_SHOWN = 2;
/** Awards shown at once, and the one achievement under them. */
export const MAX_SHOWN = PLAIN_SHOWN + 1;
export const POPUP_SECONDS = 2.6;
export const ACHIEVEMENT_SECONDS = 4;

const isAchievement = (popup: Popup): boolean => popup.kind === 'achievement';

/** What is on screen: the newest awards, then the achievement whose turn it is. */
export const shownPopups = (list: readonly Popup[]): readonly Popup[] =>
  [...list.filter((p) => !isAchievement(p)), ...list.filter(isAchievement).slice(0, 1)];

/** The list with `added` on the end: old awards make way, achievements wait in line. */
export function queuePopups(list: readonly Popup[], added: readonly Popup[]): readonly Popup[] {
  const all = [...list, ...added];
  const plain = all.filter((p) => !isAchievement(p)).slice(-PLAIN_SHOWN);
  return all.filter((p) => isAchievement(p) || plain.includes(p));
}

/** Counts down what is on screen; a message waiting its turn keeps its time. */
export function agePopups(list: readonly Popup[], dt: number): readonly Popup[] {
  if (!(dt > 0)) return list;
  const shown = new Set(shownPopups(list));
  return list.map((p) => (shown.has(p) ? { ...p, left: p.left - dt } : p)).filter((p) => p.left > 0);
}

/** The shared column inside `parent` (the HUD), made on first use. */
export function challengeColumn(parent: HTMLElement): HTMLElement {
  const found = parent.querySelector<HTMLElement>(':scope > .challenges');
  if (found) return found;
  const column = parent.appendChild(document.createElement('div'));
  column.className = 'challenges';
  return column;
}

export interface Popups {
  show(added: readonly Popup[]): void;
  /** Counts the messages down; `total` is the points line under them. */
  update(dt: number, total: number): void;
}

export function createPopups(parent: HTMLElement): Popups {
  const root = challengeColumn(parent).appendChild(document.createElement('div'));
  root.className = 'popups';
  root.setAttribute('role', 'status');
  let list: readonly Popup[] = [];
  let shown = '';

  const line = (popup: Popup): HTMLElement => {
    const row = document.createElement('p');
    row.className = `popup ${popup.kind}`;
    const title = row.appendChild(document.createElement('strong'));
    title.textContent = popup.title;
    const detail = row.appendChild(document.createElement('span'));
    detail.textContent = popup.detail;
    return row;
  };

  return {
    show(added) {
      list = queuePopups(list, added);
    },
    update(dt, total) {
      list = agePopups(list, dt);
      const visible = shownPopups(list);
      const key = JSON.stringify([visible.map((p) => [p.kind, p.title, p.detail]), visible.length ? total : 0]);
      if (key === shown) return;
      shown = key;
      const rows = visible.map(line);
      // The total follows points won, not notes or achievements on their own.
      if (visible.some((popup) => popup.kind === 'points')) {
        const sum = document.createElement('p');
        sum.className = 'popup-total';
        sum.textContent = `${Math.round(total).toLocaleString('en-US')} points`;
        rows.push(sum);
      }
      root.replaceChildren(...rows);
    },
  };
}
