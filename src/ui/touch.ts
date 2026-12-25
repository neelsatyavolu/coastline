/**
 * Driving on a touch screen, on patrol: a slide under the left thumb steers, pedals sit under the
 * right, and the buttons along the top row press the same actions as the keys. `touch.css` shows it
 * all only where the finger is the main pointer.
 */
import './touch.css';
import type { Action } from '../core/input';
import type { Hands } from '../core/gamepad';
import { clamp } from '../core/math';

/** How far a thumb slides from where it landed for full lock, px. */
const LOCK = 72;
/** Slides shorter than this, as a share of full lock, do nothing. */
const SLACK = 0.06;

/** The wheel for a thumb that has slid `dx` px: gentle near the middle, so the car can be held straight. */
export function thumbSteer(dx: number): number {
  const slide = clamp(dx / LOCK, -1, 1);
  const size = Math.max(0, Math.abs(slide) - SLACK) / (1 - SLACK);
  return Math.sign(slide) * size ** 1.5;
}

export interface Touch {
  /** The thumbs now, or null while no driving control is held. */
  read(): Hands | null;
  /** Lets go of everything, as when a menu opens under the thumbs. */
  release(): void;
}

const PEDALS = ['throttle', 'brake', 'handbrake'] as const;
type Pedal = (typeof PEDALS)[number];

export function createTouch(root: HTMLElement, act: (action: Action) => void): Touch {
  const find = (selector: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`The touch controls have no ${selector}.`);
    return found;
  };
  const slide = find('[data-steer]');
  const pedals = Object.fromEntries(PEDALS.map((name) => [name, find(`[data-pedal='${name}']`)])) as Record<Pedal, HTMLElement>;
  let thumb: { id: number; from: number } | null = null;
  let steer = 0;
  const down = new Map<Pedal, number>();

  const turn = (dx: number) => {
    steer = thumbSteer(dx);
    slide.style.setProperty('--slide', `${clamp(dx, -LOCK, LOCK)}px`);
  };
  const lift = (name: Pedal) => {
    down.delete(name);
    pedals[name].classList.remove('held');
  };
  const straighten = () => {
    thumb = null;
    turn(0);
  };

  slide.addEventListener('pointerdown', (event) => {
    if (thumb) return;
    thumb = { id: event.pointerId, from: event.clientX };
    slide.setPointerCapture(event.pointerId);
  });
  slide.addEventListener('pointermove', (event) => {
    if (thumb?.id === event.pointerId) turn(event.clientX - thumb.from);
  });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    slide.addEventListener(end, (event) => { if (thumb?.id === event.pointerId) straighten(); });
    for (const name of PEDALS) pedals[name].addEventListener(end, (event) => { if (down.get(name) === event.pointerId) lift(name); });
  }
  for (const name of PEDALS) {
    pedals[name].addEventListener('pointerdown', (event) => {
      // A second finger on a pedal already down changes nothing.
      if (down.has(name)) return;
      pedals[name].setPointerCapture(event.pointerId);
      down.set(name, event.pointerId);
      pedals[name].classList.add('held');
    });
  }
  for (const button of root.querySelectorAll<HTMLElement>('[data-action]')) {
    button.addEventListener('click', () => act(button.dataset.action as Action));
  }
  // A long press would otherwise open the browser's own menu.
  root.addEventListener('contextmenu', (event) => event.preventDefault());

  return {
    read() {
      if (!thumb && !down.size) return null;
      return { steer, throttle: down.has('throttle') ? 1 : 0, brake: down.has('brake') ? 1 : 0, handbrake: down.has('handbrake') };
    },
    release() {
      straighten();
      PEDALS.forEach(lift);
    },
  };
}
