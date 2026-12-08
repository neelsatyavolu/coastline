/**
 * Race mode's part of the menus: "Race the AI" on the open road's start screen,
 * and in race mode the difficulty choice in the garage, the best time for that
 * car and level, and the way back to the open road.
 */
import { element } from '../ui/hud';
import { LEVEL_NAMES, bestKey, isLevel, lapTime, loadBest, raceLink, type Level } from './level';
import { chooseLevel, currentLevel } from './session';

const LAST_KEY = 'coastline.raceLevel';

function lastLevel(): Level {
  try {
    const saved = localStorage.getItem(LAST_KEY);
    return isLevel(saved) ? saved : 'medium';
  } catch (error) {
    console.warn('The last race level could not be read.', error);
    return 'medium';
  }
}

function remember(level: Level): void {
  try {
    localStorage.setItem(LAST_KEY, level);
  } catch (error) {
    console.warn('The race level could not be saved.', error);
  }
}

/** `level` is this visit's level in race mode, or null on the open road. */
export function setUpRaceMode(level: Level | null): void {
  if (level === null) {
    element('race').addEventListener('click', () => location.assign(raceLink(location.href, lastLevel())));
    return;
  }
  document.body.classList.add('in-race');
  chooseLevel(level);
  remember(level);
  element('lede').textContent = 'Three laps of Punta Brava, a 4.5 km circuit with a long straight, esses, a hairpin '
    + 'and a chicane. Four drivers race the same car as yours; choose how well they drive, then start from the back.';
  element('drive').textContent = 'Go to the grid';

  const form = element<HTMLFormElement>('garage');
  const best = element('race-best');
  const radio = (value: string): HTMLInputElement | null =>
    form.querySelector<HTMLInputElement>(`input[name="race-level"][value="${value}"]`);
  const showBest = (): void => {
    const car = form.querySelector<HTMLInputElement>('input[name="car"]:checked')?.value;
    const time = car ? loadBest()[bestKey(currentLevel(), car)] : undefined;
    best.textContent = time === undefined ? '' : `Best ${lapTime(time)} on ${LEVEL_NAMES[currentLevel()]}`;
  };
  const checked = radio(level);
  if (checked) checked.checked = true;
  form.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement | null;
    if (target?.name === 'race-level' && isLevel(target.value)) {
      chooseLevel(target.value);
      remember(target.value);
      history.replaceState(null, '', raceLink(location.href, target.value));
    }
    if (target?.name === 'race-level' || target?.name === 'car') showBest();
  });
  showBest();
  // The garage marks the chosen car once it is built.
  queueMicrotask(showBest);
}
