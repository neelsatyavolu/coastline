/** The shared drive's controls: the buttons in the menus and the line in the dials. */
import type { ConditionsId } from '../world/conditions/presets';
import { element } from '../ui/hud';
import { healthColour, inviteLink, newRoom } from './room';

const COPIED = 'Link copied. Send it to up to three friends.';

async function copy(link: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(link);
    return true;
  } catch (error) {
    // Refused or unavailable: the link is shown to copy by hand instead.
    console.warn("The link couldn't be copied.", error);
    return false;
  }
}

/**
 * Wires the menus. In single player, "Play with friends" copies a new link and
 * moves into that room; in a room, the menus offer the link again and a way out.
 */
export function setUpInvites(room: string | null, conditions: () => ConditionsId): void {
  if (room === null) {
    element('friends').addEventListener('click', () => {
      const link = inviteLink(location.href, newRoom(), conditions());
      // Moves on whether or not the copy worked: the next page offers it again.
      void copy(link).then((copied) => {
        try {
          if (copied) sessionStorage.setItem('coastline.invited', '1');
        } catch (error) {
          console.warn('This browser keeps nothing between pages.', error);
        }
        location.assign(link);
      });
    });
    return;
  }
  document.body.classList.add('in-room');
  const link = inviteLink(location.href, room, conditions());
  element('lede').textContent = 'You’re in a shared drive. Ram each other: wreck a friend’s car to score.';
  element('drive').textContent = 'Join the drive';
  let invited = false;
  try {
    invited = sessionStorage.getItem('coastline.invited') !== null;
    sessionStorage.removeItem('coastline.invited');
  } catch (error) {
    console.warn('This browser keeps nothing between pages.', error);
  }
  for (const block of document.querySelectorAll<HTMLElement>('.invite')) {
    block.hidden = false;
    const note = block.querySelector<HTMLElement>('.invite-note')!;
    const field = block.querySelector<HTMLInputElement>('.invite-link')!;
    if (invited) note.textContent = COPIED;
    field.value = link;
    field.addEventListener('focus', () => field.select());
    block.querySelector('.invite-copy')!.addEventListener('click', () => {
      void copy(link).then((copied) => {
        note.textContent = copied ? COPIED : 'Select the link and copy it.';
        if (!copied) field.focus();
      });
    });
  }
}

export interface Row {
  readonly name: string;
  readonly colour: string;
  readonly health: number;
  readonly score: number;
}

export interface FriendsPanel {
  /** The standing line, e.g. who is here. */
  show(text: string): void;
  /** A message that gives way to the standing line after a moment. */
  say(text: string): void;
  /** Everyone's health and wrecks. */
  scores(rows: readonly Row[]): void;
}

const SAID_FOR = 3500;

export function createFriendsPanel(parent: HTMLElement): FriendsPanel {
  const panel = document.createElement('div');
  panel.className = 'friends';
  const line = document.createElement('p');
  line.className = 'friends-line';
  line.setAttribute('role', 'status');
  const board = document.createElement('ul');
  board.className = 'scores';
  board.setAttribute('aria-label', 'Health and wrecks');
  panel.append(line, board);
  parent.appendChild(panel);
  let standing = '';
  let until = 0;
  let timer = 0;
  let drawn = '';
  const draw = (text: string): void => {
    if (line.textContent !== text) line.textContent = text;
  };
  const cell = (tag: string, name: string, text = ''): HTMLElement => {
    const made = document.createElement(tag);
    made.className = name;
    made.textContent = text;
    return made;
  };
  return {
    show(text) {
      standing = text;
      if (performance.now() >= until) draw(text);
    },
    say(text) {
      until = performance.now() + SAID_FOR;
      draw(text);
      clearTimeout(timer);
      timer = window.setTimeout(() => draw(standing), SAID_FOR);
    },
    scores(rows) {
      const next = JSON.stringify(rows.map((r) => ({ ...r, health: Math.ceil(r.health) })));
      if (next === drawn) return;
      drawn = next;
      board.replaceChildren(...rows.map(({ name, colour, health, score }) => {
        const row = document.createElement('li');
        const who = cell('span', 'who', name);
        who.style.borderColor = colour;
        const bar = cell('span', 'health');
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', `${Math.ceil(health)} health`);
        const fill = cell('i', '');
        fill.style.width = `${health}%`;
        fill.style.background = healthColour(health);
        bar.append(fill);
        const wrecks = cell('strong', 'wrecks', String(score));
        wrecks.title = 'Cars wrecked';
        row.append(who, bar, wrecks);
        return row;
      }));
    },
  };
}
