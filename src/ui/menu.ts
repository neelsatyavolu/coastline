/** Start screen, loading state, the pause sheet and the garage in both. */
import { carById, isPolice } from '../car/catalog';
import { browserPad } from '../core/gamepad';
import { parsePreferences, type Preferences } from '../core/settings';
import { loadProgress } from '../game/progress';
import { patrolRoad } from '../world/roadProfile';
import type { PatrolMode } from '../patrol/feature';
import { bestShift, rank, toNext } from '../patrol/shiftSheet';
import type { GarageChoice } from '../garage/choice';
import { applyIntent, createPadMenu } from '../garage/padMenu';
import { createGarageScreen } from '../garage/screen';
import type { FreeArea } from '../garage/turntable';
import { element } from './hud';
import { drawCommendations, drawRecords } from './records';

export interface Menu {
  progress(fraction: number, text: string): void;
  ready(): void;
  fail(message: string): void;
  hideStart(): void;
  setPaused(paused: boolean): void;
  /** A car is loading; driving waits until it is on the road. */
  setCarBusy(busy: boolean): void;
  /** Where on screen the car can be seen while the garage is open, else null. */
  garageView(): FreeArea | null;
  /** Shows the garage at `choice` without reporting it back (the car actually on the road). */
  showChoice(choice: GarageChoice): void;
  /** Shows settings changed from outside the menu (a key), without reporting them back. */
  showPreferences(next: Preferences): void;
}

export interface MenuEvents {
  start(watch: boolean, beat?: PatrolMode): void;
  resume(): void;
  pause(): void;
  change(next: Preferences): void;
  choose(choice: GarageChoice): void;
  ui?(cue: 'hover' | 'click'): void;
}

const CONDITION_NAMES: Readonly<Record<Preferences['conditions'], string>> = {
  golden: 'golden hour', dusk: 'dusk', night: 'night', rain: 'rain', fog: 'fog',
};
const TRAFFIC_NAMES: Readonly<Record<Preferences['traffic'], string>> = {
  off: 'no traffic', light: 'light traffic', busy: 'busy traffic',
};

function fill(form: HTMLFormElement, values: object): void {
  for (const [name, value] of Object.entries(values)) {
    const field = form.elements.namedItem(name);
    if (field instanceof RadioNodeList) field.value = String(value);
    else if (field instanceof HTMLInputElement) field.value = String(value);
  }
}

export function createMenu(initial: Preferences, choice: GarageChoice, on: MenuEvents): Menu {
  const start = element('start');
  const pause = element('pause');
  const pauseMain = element('pause-main');
  const pauseGarage = element('pause-garage');
  const settings = element<HTMLFormElement>('settings');
  const garageForm = element<HTMLFormElement>('garage');
  const patrol = isPolice(choice.car) && patrolRoad;
  if (patrol) {
    garageForm.querySelector('[name="traffic"][value="light"] + span')!.textContent = 'City';
    garageForm.querySelector('[name="traffic"][value="busy"] + span')!.textContent = 'Rush hour';
  }
  const trafficNames = patrol ? { off: 'no traffic', light: 'city traffic', busy: 'rush hour' } : TRAFFIC_NAMES;
  let preferences = initial;
  let busy = false;

  const summary = (): void => {
    const car = carById(garage.choice.car).spec.name;
    element('garage-summary').textContent =
      `${car}, ${CONDITION_NAMES[preferences.conditions]}, ${
        document.body.classList.contains('in-room') ? 'shared drive'
          : document.body.classList.contains('in-race') ? 'race mode' : trafficNames[preferences.traffic]}`;
  };
  const garage = createGarageScreen(garageForm, choice, initial.units, loadProgress().points, {
    choose(next) {
      on.choose(next);
      summary();
    },
  });

  /** Points and records as saved now: paints they open, and the records disclosures. */
  const refresh = (): void => {
    const progress = loadProgress();
    garage.setPoints(progress.points);
    const best = patrol ? bestShift() : 0;
    element('shift-record').hidden = !best;
    if (best) element('shift-record').textContent = `${rank().name}, ${toNext(rank())}. Best shift ${best.toLocaleString('en-US')}.`;
    if (patrol) drawCommendations(element('commendations'), progress);
    for (const id of ['start-records', 'pause-records']) drawRecords(element(id), progress, preferences.units);
  };

  fill(settings, initial);
  fill(garageForm, { conditions: initial.conditions, traffic: initial.traffic });
  summary();
  const changed = (): void => {
    preferences = parsePreferences({
      ...preferences, ...Object.fromEntries(new FormData(settings)),
      conditions: new FormData(garageForm).get('conditions'), traffic: new FormData(garageForm).get('traffic'),
    });
    garage.setUnits(preferences.units);
    refresh();
    summary();
    on.change(preferences);
  };
  settings.addEventListener('input', changed);
  garageForm.addEventListener('input', (event) => {
    const name = (event.target as HTMLInputElement | null)?.name;
    if (name === 'conditions' || name === 'traffic') changed();
  });
  settings.addEventListener('submit', (event) => event.preventDefault());

  const startShown = (): boolean => !start.classList.contains('gone') && !element('ready').hidden;
  const garageInPause = (): boolean => !pause.hidden && !pauseGarage.hidden;

  const openGarage = (): void => {
    refresh();
    garage.moveTo(element('pause-garage-slot'));
    pauseMain.hidden = true;
    pauseGarage.hidden = false;
    pause.setAttribute('aria-labelledby', 'pause-garage-title');
    pause.scrollTop = 0;
    garage.focus();
  };
  const closeGarage = (): void => {
    pauseGarage.hidden = true;
    pauseMain.hidden = false;
    pause.setAttribute('aria-labelledby', 'pause-title');
    element('open-garage').focus();
  };
  const go = (action: () => void) => (): void => {
    // A car still loading would arrive mid-drive; the status line says why nothing happened.
    if (!busy) action();
  };

  element('drive').addEventListener('click', go(() => on.start(false, patrol ? 'shift' : 'chase')));
  element('chase').addEventListener('click', go(() => on.start(false, 'chase')));
  element('roadside').addEventListener('click', go(() => on.start(false, 'roadside')));
  element('watch').addEventListener('click', go(() => on.start(true)));
  element('resume').addEventListener('click', () => on.resume());
  element('garage-done').addEventListener('click', () => on.resume());
  element('menu-button').addEventListener('click', () => on.pause());
  element('open-garage').addEventListener('click', openGarage);
  element('garage-back').addEventListener('click', closeGarage);

  // Subtle UI feedback for menu buttons and options.
  const bindUiSound = (root: HTMLElement): void => {
    root.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement | null)?.closest('button, label, summary');
      if (target) on.ui?.('click');
    });
    let lastHover: Element | null = null;
    root.addEventListener('pointerover', (event) => {
      const target = (event.target as HTMLElement | null)?.closest('button, label, summary');
      if (target && target !== lastHover) {
        lastHover = target;
        on.ui?.('hover');
      } else if (!target) {
        lastHover = null;
      }
    });
  };
  bindUiSound(start);
  bindUiSound(pause);
  // Esc in the pause garage steps back to the pause sheet rather than driving off.
  addEventListener('keydown', (event) => {
    if (event.code !== 'Escape' || !garageInPause()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeGarage();
  }, { capture: true });

  // The pad works the start screen and the pause sheet.
  const pad = createPadMenu();
  const readPad = browserPad();
  const openSheet = (): HTMLElement | null => {
    if (!pause.hidden) return garageInPause() ? pauseGarage : pauseMain;
    return startShown() ? start : null;
  };
  const padLoop = (now: number): void => {
    const sheet = openSheet();
    const intents = pad.poll(sheet ? readPad() : null, now / 1000);
    for (const intent of intents) {
      applyIntent(sheet!, intent, () => {
        if (garageInPause()) closeGarage();
        else if (!pause.hidden) on.resume();
      });
    }
    requestAnimationFrame(padLoop);
  };
  requestAnimationFrame(padLoop);

  return {
    progress(fraction, text) {
      const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
      element('progress').style.setProperty('--done', `${percent}%`);
      element('progress').parentElement!.setAttribute('aria-valuenow', String(percent));
      element('loading-text').textContent = text;
    },
    ready() {
      refresh();
      element('loading').hidden = true;
      element('ready').hidden = false;
      const first = matchMedia('(pointer: coarse)').matches && !isPolice(choice.car) ? 'watch' : 'drive';
      // On a small screen the patrol's title stays in view.
      element(first).focus({ preventScroll: isPolice(choice.car) });
    },
    fail(message) {
      element('loading').hidden = true;
      element('ready').hidden = true;
      const box = element('error');
      box.textContent = message;
      box.hidden = false;
    },
    showPreferences(next) {
      preferences = next;
      fill(settings, next);
    },
    hideStart() {
      start.classList.add('gone');
      (document.activeElement as HTMLElement | null)?.blur();
    },
    setPaused(paused) {
      pause.hidden = !paused;
      if (paused) {
        refresh();
        closeGarage();
        element('resume').focus();
      } else {
        (document.activeElement as HTMLElement | null)?.blur();
      }
    },
    setCarBusy(next) {
      busy = next;
      garage.setBusy(next);
      for (const id of ['drive', 'watch', 'resume', 'garage-done']) element(id).setAttribute('aria-disabled', String(next));
    },
    showChoice(next) {
      garage.show(next);
      summary();
    },
    garageView() {
      const sheet = startShown() ? start : garageInPause() ? pauseGarage : null;
      if (!sheet) return null;
      const column = (sheet === start ? start.querySelector('.column') : pauseGarage)!;
      const box = column.getBoundingClientRect();
      const width = innerWidth;
      const height = innerHeight;
      // Wide windows keep the column on the left; narrow ones stack it below the car.
      if (box.width < width * 0.7) return { x: box.right, y: 0, width: width - box.right, height };
      const heading = column.querySelector('h1, h2')!.getBoundingClientRect().top;
      return { x: 0, y: 0, width, height: Math.max(height * 0.3, Math.min(height, heading - 8)) };
    },
  };
}
