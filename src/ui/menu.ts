/** Start screen, loading state and the pause sheet. */
import { parsePreferences, type Preferences } from '../core/settings';
import { element } from './hud';

export interface Menu {
  progress(fraction: number, text: string): void;
  ready(): void;
  fail(message: string): void;
  hideStart(): void;
  setPaused(paused: boolean): void;
}

export function createMenu(
  initial: Preferences,
  on: { start(watch: boolean): void; resume(): void; pause(): void; change(next: Preferences): void },
): Menu {
  const start = element('start');
  const pause = element('pause');
  const form = element<HTMLFormElement>('settings');

  for (const [name, value] of Object.entries(initial)) {
    const field = form.elements.namedItem(name);
    if (field instanceof RadioNodeList) field.value = String(value);
    else if (field instanceof HTMLInputElement) field.value = String(value);
  }
  form.addEventListener('input', () => on.change(parsePreferences(Object.fromEntries(new FormData(form)))));
  form.addEventListener('submit', (event) => event.preventDefault());
  element('drive').addEventListener('click', () => on.start(false));
  element('watch').addEventListener('click', () => on.start(true));
  element('resume').addEventListener('click', () => on.resume());
  element('menu-button').addEventListener('click', () => on.pause());

  return {
    progress(fraction, text) {
      const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
      element('progress').style.setProperty('--done', `${percent}%`);
      element('progress').parentElement!.setAttribute('aria-valuenow', String(percent));
      element('loading-text').textContent = text;
    },
    ready() {
      element('loading').hidden = true;
      element('ready').hidden = false;
      const first = matchMedia('(pointer: coarse)').matches ? 'watch' : 'drive';
      element(first).focus();
    },
    fail(message) {
      element('loading').hidden = true;
      element('ready').hidden = true;
      const box = element('error');
      box.textContent = message;
      box.hidden = false;
    },
    hideStart() {
      start.classList.add('gone');
      (document.activeElement as HTMLElement | null)?.blur();
    },
    setPaused(paused) {
      pause.hidden = !paused;
      if (paused) element('resume').focus();
      else (document.activeElement as HTMLElement | null)?.blur();
    },
  };
}
