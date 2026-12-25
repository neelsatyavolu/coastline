/** The chase as the driver reads it: the panel, the turn sign, the arrow to a suspect out of
 * view, points as they are earned and what dispatch says. Touches the page only on a change. */
import * as THREE from 'three';
import { element } from '../ui/hud';

export interface Gauge { readonly id: 'gap' | 'suspect' | 'cruiser'; readonly value: number; readonly text: string; readonly warn?: boolean }
export interface GearState { readonly id: 'spikes' | 'roadblock'; readonly wait: number }
export interface TurnSign { readonly side: 'left' | 'right'; readonly title: string; readonly detail: string }

export interface PanelState {
  /** Small line over the title: which call this is and the points so far. */
  readonly call?: string;
  readonly title: string;
  /** A short figure beside the title. */
  readonly figure?: string;
  /** The one thing to do now. */
  readonly todo: string;
  readonly detail?: string;
  readonly note?: string;
  readonly gauges?: readonly Gauge[];
  readonly gear?: readonly GearState[];
  readonly turn?: TurnSign | null;
  readonly losing?: boolean;
  /** 0 to 1 while holding a stopped suspect. */
  readonly hold?: number;
}

const GAUGES = ['gap', 'suspect', 'cruiser'] as const;
const GEAR = ['spikes', 'roadblock'] as const;
const FEED_LIFE = 2600;
const FEED_MOST = 4;
/** How near the edges of the view a suspect still counts as in it. */
const EDGE = 0.94;

export function createPanel() {
  const root = element('pursuit');
  const turn = element('turn');
  const bearing = element('bearing');
  const feed = element('feed');
  const radio = element('radio');
  const cache = new Map<string, string>();
  const changed = (key: string, value: string): boolean => {
    if (cache.get(key) === value) return false;
    cache.set(key, value);
    return true;
  };
  const write = (id: string, text: string | undefined): void => {
    if (!changed(id, text ?? '')) return;
    element(id).textContent = text ?? '';
    element(id).hidden = !text;
  };
  const style = (node: HTMLElement, name: string, value: string): void => {
    if (changed(`${node.id}${name}`, value)) node.style.setProperty(name, value);
  };
  // Even setting it to what it was makes the browser work out the page's styles again.
  const hide = (node: HTMLElement, hidden: boolean): void => { if (node.hidden !== hidden) node.hidden = hidden; };
  const at = new THREE.Vector3();
  let quiet = 0;
  /** The newest line of the points feed. */
  let latest: { readonly item: HTMLElement; readonly label: string; points: number; gone: number } | null = null;
  const line = (points: number, label: string): string => `${points > 0 ? '+' : '−'}${Math.abs(points)}  ${label}`;
  const expire = (item: HTMLElement) => () => item.remove();

  return {
    show(state: PanelState): void {
      root.hidden = false;
      root.classList.toggle('losing', !!state.losing);
      root.classList.toggle('holding', state.hold !== undefined);
      style(root, '--hold', (state.hold ?? 0).toFixed(2));
      write('pursuit-call', state.call);
      write('pursuit-title', state.title);
      write('pursuit-status', state.todo);
      write('pursuit-figure', state.figure);
      write('pursuit-detail', state.detail);
      write('pursuit-backup', state.note);
      for (const id of GAUGES) {
        const gauge = state.gauges?.find((g) => g.id === id);
        const row = element(`gauge-${id}`);
        row.hidden = !gauge;
        if (!gauge) continue;
        style(row, '--value', Math.max(0, Math.min(1, gauge.value)).toFixed(2));
        row.classList.toggle('warn', !!gauge.warn);
        write(`gauge-${id}-text`, gauge.text);
      }
      element('pursuit-gear').hidden = !state.gear;
      for (const id of GEAR) {
        const item = state.gear?.find((g) => g.id === id);
        if (!item) continue;
        const ready = item.wait <= 0;
        element(`gear-${id}`).classList.toggle('ready', ready);
        write(`gear-${id}-wait`, ready ? 'Ready' : `${Math.ceil(item.wait)} s`);
      }
      hide(turn, !state.turn);
      if (state.turn) {
        turn.dataset.side = state.turn.side;
        write('turn-title', state.turn.title);
        write('turn-detail', state.turn.detail);
      }
    },
    /** Points an arrow at the edge of the screen to a place out of view; null puts it away. */
    point(camera: THREE.Camera, place: THREE.Vector3 | null): void {
      if (!place) { hide(bearing, true); return; }
      at.copy(place).applyMatrix4(camera.matrixWorldInverse);
      const behind = at.z > 0;
      const { x, y } = at.applyMatrix4(camera.projectionMatrix);
      hide(bearing, !behind && Math.abs(x) < EDGE && Math.abs(y) < EDGE);
      if (bearing.hidden) return;
      // Behind the camera the picture is mirrored, so the side has to be turned back.
      const side = behind ? -x : x;
      bearing.dataset.side = side < 0 ? 'left' : 'right';
      bearing.classList.toggle('behind', behind);
    },
    /** Points just earned or lost. */
    score(label: string, points: number): void {
      // The same thing again while its line still shows adds to that line: a fence is many panels.
      if (latest?.item.isConnected && latest.label === label && latest.points > 0 === points > 0) {
        latest.points += points;
        latest.item.textContent = line(latest.points, label);
        // Back to where the line has just come up, so it stays as long as a new one.
        for (const animation of latest.item.getAnimations()) animation.currentTime = FEED_LIFE * 0.1;
        clearTimeout(latest.gone);
        latest.gone = window.setTimeout(expire(latest.item), FEED_LIFE * 0.9);
        return;
      }
      const item = document.createElement('li');
      item.textContent = line(points, label);
      if (points < 0) item.className = 'loss';
      feed.append(item);
      while (feed.children.length > FEED_MOST) feed.firstElementChild!.remove();
      latest = { item, label, points, gone: window.setTimeout(expire(item), FEED_LIFE) };
    },
    /** Something from dispatch, shown for as long as it takes to read. */
    say(text: string): void {
      radio.textContent = text;
      radio.classList.add('shown');
      clearTimeout(quiet);
      quiet = window.setTimeout(() => radio.classList.remove('shown'), 2600 + text.length * 55);
    },
    clear(): void {
      feed.replaceChildren();
      radio.classList.remove('shown');
      bearing.hidden = true;
    },
  };
}
export type Panel = ReturnType<typeof createPanel>;
