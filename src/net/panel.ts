/** The shared drive's controls: the buttons in the menus and the line in the dials. */
import type { ConditionsId } from '../world/conditions/presets';
import { element } from '../ui/hud';
import { inviteLink, newRoom } from './room';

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
  element('lede').textContent = 'You’re in a shared drive. Cars here are solid: go and find each other.';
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

export interface FriendsLine {
  /** The standing line, e.g. who is here. */
  show(text: string): void;
  /** A message that gives way to the standing line after a moment. */
  say(text: string): void;
}

const SAID_FOR = 3500;

export function createFriendsLine(parent: HTMLElement): FriendsLine {
  const line = document.createElement('p');
  line.className = 'friends-line';
  line.setAttribute('role', 'status');
  parent.appendChild(line);
  let standing = '';
  let until = 0;
  let timer = 0;
  const draw = (text: string): void => {
    if (line.textContent !== text) line.textContent = text;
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
  };
}
