/** The dials. Only touches the DOM when a shown value changes. */
export interface HudState {
  /** m/s */
  readonly speed: number;
  /** Metres driven. */
  readonly distance: number;
  readonly gear: string;
  /** 0..1 of the rev range. */
  readonly revs: number;
  readonly units: 'mph' | 'kmh';
  readonly flag: string;
}

export interface Hud {
  update(state: HudState): void;
  announce(text: string): void;
  visible: boolean;
  /** Hides the dials, leaving the menu button and camera name. */
  quiet: boolean;
  /** Flashes the edges of the screen for a hit at this closing speed in m/s. */
  jolt(speed: number): void;
}

const DASHES = 22;

export const speedIn = (units: 'mph' | 'kmh', metresPerSecond: number): number =>
  Math.round(metresPerSecond * (units === 'mph' ? 2.23694 : 3.6));

export const distanceIn = (units: 'mph' | 'kmh', metres: number): string =>
  (metres / (units === 'mph' ? 1609.344 : 1000)).toFixed(1);

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page is missing #${id}.`);
  return found as T;
}

export function createHud(): Hud {
  const root = element('hud');
  const bar = element('revs');
  const dashes = Array.from({ length: DASHES }, () => bar.appendChild(document.createElement('i')));
  dashes.forEach((dash, i) => {
    if (i >= DASHES * 0.82) dash.classList.add('top');
    else if (i >= DASHES * 0.62) dash.classList.add('high');
  });
  const camera = element('camera-name');
  const cache = new Map<string, string>();
  const write = (id: string, text: string): void => {
    if (cache.get(id) === text) return;
    cache.set(id, text);
    element(id).textContent = text;
  };
  let lit = -1;
  let quiet = false;
  let fade = 0;

  return {
    get visible() { return !root.hidden; },
    set visible(next: boolean) { root.hidden = !next; },
    get quiet() { return quiet; },
    set quiet(next: boolean) {
      if (next === quiet) return;
      quiet = next;
      root.classList.toggle('quiet', next);
    },
    jolt(speed) {
      if (speed < 3) return;
      element('jolt').animate(
        [{ opacity: Math.min(1, speed / 18) }, { opacity: 0 }], { duration: 520, easing: 'ease-out' },
      );
    },
    update(state) {
      write('speed', String(speedIn(state.units, state.speed)));
      write('speed-unit', state.units === 'mph' ? 'mph' : 'km/h');
      write('distance', distanceIn(state.units, state.distance));
      write('distance-unit', state.units === 'mph' ? 'mi' : 'km');
      write('gear', state.gear);
      write('assist-flag', state.flag);
      // The scale starts just under idle so the useful range fills the bar.
      const next = Math.round(Math.max(0, Math.min(1, (state.revs - 0.14) / 0.84)) * DASHES);
      if (next !== lit) {
        lit = next;
        dashes.forEach((dash, i) => dash.classList.toggle('on', i < next));
      }
      bar.classList.toggle('shift', state.revs > 0.955);
    },
    announce(text) {
      camera.textContent = text;
      camera.classList.add('shown');
      clearTimeout(fade);
      fade = window.setTimeout(() => camera.classList.remove('shown'), 2200);
    },
  };
}
