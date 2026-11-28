/**
 * The on-screen warning of a sharp bend: an arrow for the first turn, the
 * grade, the advisory speed and the distance counting down. It turns red once
 * the car can no longer brake to the advisory speed in time.
 */
import { WARNING_DECEL, nextBend, warningDistance } from '../world/bends';

export type Units = 'mph' | 'kmh';

export interface CalloutView {
  /** The first turn goes right. */
  readonly right: boolean;
  readonly grade: string;
  readonly advisory: string;
  readonly distance: string;
  /** Braking at WARNING_DECEL would no longer get down to the advisory speed. */
  readonly late: boolean;
}

const MPH = 0.44704;
const FEET = 3.28084;

const GRADE_NAMES = { tight: 'Sharp bends', severe: 'Severe bends' } as const;

function distanceText(metres: number, units: Units): string {
  if (units === 'kmh') return `${Math.round(metres / 10) * 10} m`;
  return `${(Math.round((metres * FEET) / 50) * 50).toLocaleString('en-US')} ft`;
}

const advisoryText = (mph: number, units: Units): string =>
  units === 'mph' ? `${mph} mph` : `${Math.round((mph * 1.609344) / 5) * 5} km/h`;

/**
 * What the callout shows for a car at `s` going `speed` m/s, or null when no
 * bend is within warning distance. `forward` is false when the car is driving
 * down the road, against the direction the warnings are for.
 */
export function calloutFor(s: number, speed: number, forward: boolean, units: Units): CalloutView | null {
  if (!forward) return null;
  const bend = nextBend(s);
  if (!bend) return null;
  const distance = bend.start - s;
  if (distance < 0 || distance > warningDistance(speed, bend.mph)) return null;
  const v = bend.mph * MPH;
  const stopping = (speed * speed - v * v) / (2 * WARNING_DECEL);
  return {
    right: bend.entry > 0,
    grade: GRADE_NAMES[bend.grade],
    advisory: advisoryText(bend.mph, units),
    distance: distanceText(distance, units),
    late: speed > v && distance < stopping,
  };
}

export interface BendCallout {
  update(s: number, speed: number, forward: boolean, units: Units): void;
}

/** A reverse-curve arrow drawn for a right-hand first turn; mirrored for left. */
const ARROW = `<svg viewBox="0 0 48 64" aria-hidden="true"><path d="M18 60 V48 L32 34 V26 L18 14 V8" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/><path d="M8 12 L18 0 L28 12 Z" fill="currentColor"/></svg>`;

/** Builds the callout inside `parent` (the HUD). Only touches the DOM when what it shows changes. */
export function createBendCallout(parent: HTMLElement): BendCallout {
  const root = document.createElement('div');
  root.className = 'bend-callout';
  root.setAttribute('role', 'status');
  root.hidden = true;
  root.innerHTML = `<span class="bend-arrow">${ARROW}</span>`
    + '<span class="bend-text"><strong class="bend-grade"></strong><span class="bend-advisory"></span></span>'
    + '<span class="bend-distance"></span>';
  parent.appendChild(root);
  const part = (selector: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`The bend callout is missing ${selector}.`);
    return found;
  };
  const arrow = part('.bend-arrow');
  const grade = part('.bend-grade');
  const advisory = part('.bend-advisory');
  const distance = part('.bend-distance');
  let shown = '';

  return {
    update(s, speed, forward, units) {
      const view = calloutFor(s, speed, forward, units);
      const key = view ? JSON.stringify(view) : '';
      if (key === shown) return;
      shown = key;
      root.hidden = !view;
      if (!view) return;
      arrow.classList.toggle('left', !view.right);
      root.classList.toggle('late', view.late);
      grade.textContent = view.grade;
      advisory.textContent = view.advisory;
      distance.textContent = view.distance;
    },
  };
}
