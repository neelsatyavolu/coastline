/** Photo mode's controls: a bar along the bottom of the picture. */
import { FILTERS, type FilterId } from './filters';
import { LENS, MAX_TILT, lensOfFov, type PhotoPose } from './mode';
import './photo.css';

export interface PanelEvents {
  /** Focal length in millimetres. */
  lens(mm: number): void;
  /** Radians. */
  tilt(roll: number): void;
  filter(id: FilterId): void;
  save(): void;
  done(): void;
}

export interface Panel {
  show(): void;
  hide(): void;
  /** Hides or brings back the bar while composing. */
  toggle(): void;
  update(pose: PhotoPose): void;
  choose(id: FilterId): void;
  status(text: string): void;
  /** Shows the gamepad's controls while one is plugged in. */
  gamepad(present: boolean): void;
}

const DEGREES = 180 / Math.PI;
const TILT = Math.round(MAX_TILT * DEGREES);

const chip = ({ id, name }: (typeof FILTERS)[number]): string =>
  `<label><input type="radio" name="filter" value="${id}" /><span>${name}</span></label>`;

const MARKUP = `
  <form class="photo-bar">
    <fieldset class="photo-filters"><legend>Filter</legend>${FILTERS.map(chip).join('')}</fieldset>
    <label class="photo-slider">Zoom <input type="range" name="lens" min="${LENS.min}" max="${LENS.max}" step="1" />
      <output name="lensValue"></output></label>
    <label class="photo-slider">Tilt <input type="range" name="tilt" min="-${TILT}" max="${TILT}" step="1" />
      <output name="tiltValue"></output></label>
    <div class="photo-go">
      <button type="button" class="sign" data-save>Save PNG</button>
      <button type="button" class="plain" data-done>Done <kbd>O</kbd></button>
      <p role="status" class="photo-status"></p>
    </div>
    <p class="photo-keys">Drag to look, wheel to zoom. <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> move,
      <kbd>E</kbd> <kbd>Q</kbd> up and down, <kbd>Z</kbd> <kbd>X</kbd> tilt, <kbd>H</kbd> hides this.</p>
    <p class="photo-keys photo-pad">Gamepad: sticks move and look, triggers sink and rise, bumpers tilt, d-pad zooms and
      changes filter, A saves, Y hides the controls, B goes back.</p>
  </form>`;

export function createPanel(on: PanelEvents): Panel {
  const root = document.createElement('div');
  root.id = 'photo';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Photo mode');
  root.hidden = true;
  root.innerHTML = MARKUP;
  document.body.append(root);

  const form = root.querySelector('form')!;
  const field = (name: string): HTMLInputElement => form.elements.namedItem(name) as HTMLInputElement;
  const save = root.querySelector<HTMLButtonElement>('[data-save]')!;
  const status = root.querySelector<HTMLElement>('.photo-status')!;

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === 'lens') on.lens(Number(input.value));
    else if (input.name === 'tilt') on.tilt(Number(input.value) / DEGREES);
    else if (input.name === 'filter') on.filter(input.value as FilterId);
  });
  save.addEventListener('click', () => on.save());
  root.querySelector('[data-done]')!.addEventListener('click', () => on.done());

  /** Writes a slider and its figure only when they change. */
  const show = (name: 'lens' | 'tilt', value: number, text: string): void => {
    const output = form.elements.namedItem(`${name}Value`) as HTMLOutputElement;
    if (output.textContent === text) return;
    output.textContent = text;
    field(name).value = String(value);
  };

  return {
    show() {
      root.hidden = false;
      form.hidden = false;
      status.textContent = '';
      save.focus();
    },
    hide() {
      root.hidden = true;
      (document.activeElement as HTMLElement | null)?.blur();
    },
    toggle() {
      form.hidden = !form.hidden;
      if (!form.hidden) save.focus();
    },
    update(pose) {
      const mm = Math.round(lensOfFov(pose.fov));
      show('lens', mm, `${mm} mm`);
      const degrees = Math.round(pose.roll * DEGREES) || 0;
      show('tilt', degrees, `${degrees}°`);
    },
    choose(id) {
      (form.elements.namedItem('filter') as RadioNodeList).value = id;
    },
    status(text) {
      status.textContent = text;
    },
    gamepad(present) {
      root.classList.toggle('with-pad', present);
    },
  };
}
