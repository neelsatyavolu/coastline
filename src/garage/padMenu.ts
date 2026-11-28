/**
 * Working the menus with a gamepad: the d-pad or left stick moves between rows
 * and changes the choice in a row, A presses, B goes back. Start is the game's
 * own (src/core/gamepad.ts) and pauses or resumes as before.
 */
import type { PadLike } from '../core/gamepad';

export type MenuIntent = 'up' | 'down' | 'left' | 'right' | 'press' | 'back';

const DIRECTIONS = [
  ['up', 12, 1, -1], ['down', 13, 1, 1], ['left', 14, 0, -1], ['right', 15, 0, 1],
] as const;
const PRESS = 0;
const BACK = 1;
/** How far the stick must lean to count as a direction. */
const LEAN = 0.5;
/** A held direction repeats after this long, then at this interval (seconds). */
const REPEAT_AFTER = 0.4;
const REPEAT_EVERY = 0.15;

export interface PadMenu {
  /** Call every frame a menu is open; `now` in seconds. */
  poll(pad: PadLike | null, now: number): readonly MenuIntent[];
}

export function createPadMenu(): PadMenu {
  /** When each held direction next fires; absent while it is not held. */
  const next = new Map<MenuIntent, number>();
  let before: readonly boolean[] = [];
  /** Directions held when the sheet opened: ignored until let go (the stick back in the middle). */
  const stale = new Set<MenuIntent>();
  /** The sheet was closed: whatever is held on the next poll was held for driving, not for the menu. */
  let opening = false;

  return {
    poll(pad, now) {
      if (!pad) {
        next.clear();
        before = [];
        opening = true;
        return [];
      }
      const intents: MenuIntent[] = [];
      for (const [intent, button, axis, sign] of DIRECTIONS) {
        const held = pad.buttons[button]?.pressed === true || (pad.axes[axis] ?? 0) * sign > LEAN;
        if (opening && held) stale.add(intent);
        if (!held) stale.delete(intent);
        if (stale.has(intent)) continue;
        const due = next.get(intent);
        if (!held) next.delete(intent);
        else if (due === undefined) {
          intents.push(intent);
          next.set(intent, now + REPEAT_AFTER);
        } else if (now >= due - 1e-9) {
          intents.push(intent);
          next.set(intent, now + REPEAT_EVERY);
        }
      }
      const pressed = pad.buttons.map((b) => b.pressed);
      // Buttons already down as the sheet opens (A for the handbrake, say) count as held before.
      if (opening) before = pressed;
      opening = false;
      if (pressed[PRESS] && !before[PRESS]) intents.push('press');
      if (pressed[BACK] && !before[BACK]) intents.push('back');
      before = pressed;
      return intents;
    },
  };
}

/**
 * The places focus can stop in `root`, in page order: one per radio group.
 * Links are left out (they open tabs), as are mouse-only buttons.
 */
function stops(root: HTMLElement): HTMLElement[] {
  const seen = new Set<string>();
  const found: HTMLElement[] = [];
  for (const element of root.querySelectorAll<HTMLElement>('button:not([tabindex="-1"]), summary, input')) {
    if (element.getClientRects().length === 0 || (element as HTMLButtonElement).disabled) continue;
    if (element instanceof HTMLInputElement && element.type === 'radio') {
      if (seen.has(element.name)) continue;
      seen.add(element.name);
      const group = [...root.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${element.name}"]`)];
      found.push(group.find((radio) => radio.checked) ?? element);
    } else {
      found.push(element);
    }
  }
  return found;
}

const focus = (element: HTMLElement): void => {
  // `focusVisible` makes the ring show although the move did not come from a key.
  element.focus({ focusVisible: true } as FocusOptions);
  element.scrollIntoView({ block: 'nearest' });
};

const sameStop = (a: HTMLElement, b: Element | null): boolean =>
  a === b || (a instanceof HTMLInputElement && a.type === 'radio' && b instanceof HTMLInputElement && b.name === a.name);

/** Carries out one pad move inside the open sheet. */
export function applyIntent(root: HTMLElement, intent: MenuIntent, back: () => void): void {
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && root.contains(active) ? active : null;
  if (intent === 'back') return back();
  const list = stops(root);
  if (list.length === 0) return;
  const at = inside ? list.findIndex((stop) => sameStop(stop, inside)) : -1;
  if (intent === 'up' || intent === 'down' || at < 0) {
    const step = intent === 'up' ? -1 : 1;
    focus(list[at < 0 ? 0 : Math.max(0, Math.min(list.length - 1, at + step))]!);
    return;
  }
  const here = list[at]!;
  if (intent === 'press') {
    if (!(here instanceof HTMLInputElement)) here.click();
    return;
  }
  const step = intent === 'left' ? -1 : 1;
  if (here instanceof HTMLInputElement && here.type === 'radio') {
    const group = [...root.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${here.name}"]`)];
    const target = group[(group.indexOf(here) + step + group.length) % group.length]!;
    target.checked = true;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    focus(target);
  } else if (here instanceof HTMLInputElement && here.type === 'range') {
    if (step > 0) here.stepUp();
    else here.stepDown();
    here.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
