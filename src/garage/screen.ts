/**
 * The garage: which car, its paint, its figures and model credit. It is one
 * form, shown on the start screen and moved into the pause sheet when the
 * player opens the garage there. Time of day and traffic sit in the same form
 * but belong to the preferences (src/ui/menu.ts reads them).
 */
import { CARS, carById } from '../car/catalog';
import { paintThreshold, paintUnlocked } from '../challenges/paints';
import { formatPoints, pointsLine } from '../ui/records';
import type { CarEntry, CarId } from '../car/catalog/types';
import { cycleCar, paintFor, type GarageChoice } from './choice';
import { creditOf, figuresOf, readouts, summary } from './stats';

export interface GarageScreen {
  readonly form: HTMLFormElement;
  readonly choice: GarageChoice;
  /** Figures follow the units chosen in the settings. */
  setUnits(units: 'mph' | 'kmh'): void;
  /** The player's points total: paints past it are shown locked and cannot be chosen. */
  setPoints(points: number): void;
  /** Shows `choice` without reporting it (the car on the road, after a load failed). */
  show(choice: GarageChoice): void;
  /** A car is loading: says so, and the menu holds back driving until it is ready. */
  setBusy(busy: boolean): void;
  /** Puts the garage in `slot`, keeping its state. */
  moveTo(slot: HTMLElement): void;
  /** Focuses the car row. */
  focus(): void;
}

const byId = <T extends HTMLElement>(form: HTMLFormElement, id: string): T => {
  const found = form.querySelector<T>(`#${id}`);
  if (!found) throw new Error(`The garage is missing #${id}.`);
  return found;
};

const hex = (colour: number): string => `#${colour.toString(16).padStart(6, '0')}`;

function radio(name: string, value: string, checked: boolean): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = name;
  input.value = value;
  input.checked = checked;
  return input;
}

/** A row of slanted dashes, one per car, like the centre line: the chosen one is lit. */
function carRow(list: HTMLElement, chosen: CarId): void {
  list.replaceChildren(...CARS.map(({ spec }) => {
    const label = document.createElement('label');
    const name = document.createElement('span');
    name.className = 'visually-hidden';
    name.textContent = spec.name;
    const dash = document.createElement('i');
    dash.setAttribute('aria-hidden', 'true');
    label.append(radio('car', spec.id, spec.id === chosen), dash, name);
    label.title = spec.name;
    return label;
  }));
}

function paintRow(list: HTMLElement, entry: CarEntry, chosen: number, points: number): void {
  list.replaceChildren(...entry.look.paints.map((paint, index) => {
    const open = paintUnlocked(index, points);
    const label = document.createElement('label');
    const swatch = document.createElement('i');
    swatch.setAttribute('aria-hidden', 'true');
    // White multiplies a textured livery by nothing: it shows the livery itself.
    if (paint.colour === 0xffffff) swatch.className = 'livery';
    else swatch.style.background = hex(paint.colour);
    const name = document.createElement('span');
    name.className = 'visually-hidden';
    const opens = `opens at ${formatPoints(paintThreshold(index))} points`;
    name.textContent = open ? paint.name : `${paint.name}, ${opens}`;
    const input = radio('paint', String(index), index === chosen);
    input.disabled = !open;
    label.classList.toggle('locked', !open);
    label.append(input, swatch, name);
    label.title = open ? paint.name : `${paint.name}: ${opens}`;
    return label;
  }));
}

function link(href: string, text: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noreferrer';
  anchor.textContent = text;
  return anchor;
}

export function createGarageScreen(
  form: HTMLFormElement, initial: GarageChoice, initialUnits: 'mph' | 'kmh', initialPoints: number,
  on: { choose(choice: GarageChoice): void },
): GarageScreen {
  const parts = {
    name: byId(form, 'car-name'), kind: byId(form, 'car-kind'), count: byId(form, 'car-count'),
    cars: byId(form, 'car-list'), figures: byId(form, 'car-figures'), paints: byId(form, 'paint-list'),
    paintName: byId(form, 'paint-name'), paintNote: byId(form, 'paint-note'), credit: byId(form, 'car-credit'), status: byId(form, 'car-status'),
  };
  let choice = initial;
  let units = initialUnits;
  let points = initialPoints;
  let busy = false;
  const status = (): void => {
    parts.status.textContent = busy ? `Bringing the ${carById(choice.car).spec.name} round…` : '';
  };
  /** Paint last picked for each car this visit, so flicking past a car keeps its colour. */
  const paints = new Map<CarId, number>([[initial.car, initial.paint]]);

  const drawFigures = (entry: CarEntry): void => {
    parts.figures.replaceChildren(...readouts(figuresOf(entry.spec), units).map((readout) => {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = readout.label;
      const value = document.createElement('dd');
      const number = document.createElement('strong');
      number.textContent = readout.value;
      value.append(number, ` ${readout.unit}`);
      row.append(term, value);
      return row;
    }));
  };

  const drawCredit = (entry: CarEntry): void => {
    if (!entry.look.credit.url) {
      parts.credit.textContent = entry.look.credit.title;
      return;
    }
    const credit = creditOf(entry.look);
    parts.credit.replaceChildren(
      'Model: ', link(credit.url, `“${credit.title}”`), ` by ${credit.author}, `, link(credit.licenceUrl, credit.licence), '.',
    );
  };

  const draw = (carChanged: boolean): void => {
    const entry = carById(choice.car);
    const index = CARS.indexOf(entry);
    parts.name.textContent = entry.spec.name;
    parts.kind.textContent = summary(entry);
    parts.count.textContent = `${index + 1} of ${CARS.length}`;
    if (carChanged) {
      paintRow(parts.paints, entry, choice.paint, points);
      drawCredit(entry);
    }
    parts.paintName.textContent = entry.look.paints[choice.paint]?.name ?? '';
    parts.paintNote.textContent = entry.look.paints.length > 1 ? pointsLine(points) : '';
    drawFigures(entry);
    status();
  };

  const pick = (next: GarageChoice): void => {
    if (initial.car === 'patrol') return;
    const carChanged = next.car !== choice.car;
    choice = next;
    paints.set(next.car, next.paint);
    draw(carChanged);
    on.choose(next);
  };

  const pickCar = (id: CarId): void => {
    if (id === choice.car) return;
    const radioFor = form.querySelector<HTMLInputElement>(`input[name="car"][value="${id}"]`);
    if (radioFor) radioFor.checked = true;
    pick({ car: id, paint: paintFor(carById(id), paints.get(id) ?? 0, points) });
  };

  if (initial.car !== 'patrol') carRow(parts.cars, choice.car);
  draw(true);
  form.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.name === 'car') pickCar(target.value as CarId);
    else if (target.name === 'paint') pick({ ...choice, paint: paintFor(carById(choice.car), Number(target.value), points) });
  });
  form.addEventListener('submit', (event) => event.preventDefault());
  byId(form, 'car-prev').addEventListener('click', () => pickCar(cycleCar(choice.car, -1)));
  byId(form, 'car-next').addEventListener('click', () => pickCar(cycleCar(choice.car, 1)));

  return {
    form,
    get choice() { return choice; },
    setUnits(next) {
      if (next === units) return;
      units = next;
      drawFigures(carById(choice.car));
    },
    show(next) {
      choice = next;
      paints.set(next.car, next.paint);
      const radioFor = form.querySelector<HTMLInputElement>(`input[name="car"][value="${next.car}"]`);
      if (radioFor) radioFor.checked = true;
      draw(true);
    },
    setPoints(next) {
      if (next === points) return;
      points = next;
      draw(true);
    },
    setBusy(next) {
      busy = next;
      form.classList.toggle('busy', busy);
      status();
    },
    moveTo(slot) {
      if (form.parentElement !== slot) slot.append(form);
    },
    focus() {
      form.querySelector<HTMLInputElement>(choice.car === 'patrol' ? 'input[name="conditions"]:checked' : 'input[name="car"]:checked')?.focus({ focusVisible: true } as FocusOptions);
    },
  };
}
