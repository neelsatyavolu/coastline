/**
 * Photo mode as the game sees it: the keys, mouse and gamepad that fly the free
 * camera, the bar of controls, and the way in from the pause sheet. The game
 * freezes the world around it.
 */
import type * as THREE from 'three';
import { browserPad, type PadLike } from '../core/gamepad';
import { element } from '../ui/hud';
import { cycleFilter, setFilter, type FilterId } from './filters';
import {
  applyPose, createPhotoCamera, fovOfLens, padMove, steer, tilt, turn, zoom, type Bounds, type Move, type Point,
} from './mode';
import { createPanel } from './panel';
import { photoName, savePhoto } from './save';

/** The camera has left the driver's seat once it has moved this far (metres). */
const SEAT = 0.8;
const PAD = { save: 0, back: 1, hide: 3, previous: 14, next: 15 } as const;

const KEYS: Readonly<Record<string, readonly [keyof Move, 1 | -1]>> = {
  KeyW: ['forward', 1], ArrowUp: ['forward', 1], KeyS: ['forward', -1], ArrowDown: ['forward', -1],
  KeyD: ['right', 1], ArrowRight: ['right', 1], KeyA: ['right', -1], ArrowLeft: ['right', -1],
  KeyE: ['up', 1], KeyQ: ['up', -1], KeyZ: ['roll', 1], KeyX: ['roll', -1],
  Equal: ['zoom', -1], Minus: ['zoom', 1],
};

function held(codes: ReadonlySet<string>, pad: PadLike | null): Move {
  const move = { ...padMove(pad) };
  for (const code of codes) {
    const [axis, sign] = KEYS[code]!;
    move[axis] = Math.max(-1, Math.min(1, move[axis] + sign));
  }
  return move;
}

export interface PhotoSession {
  readonly active: boolean;
  /** Whether to draw the car as seen from inside. */
  readonly inCabin: boolean;
  enter(camera: THREE.PerspectiveCamera, cockpit: boolean): void;
  leave(camera: THREE.PerspectiveCamera): void;
  /** Flies the camera for one frame, in place of the camera rig. */
  frame(camera: THREE.PerspectiveCamera, dt: number, focus: Point, ground: Bounds['ground']): void;
  look(yaw: number, pitch: number): void;
  zoom(steps: number): void;
  /** Call straight after drawing: saves the frame if asked to. */
  drawn(canvas: HTMLCanvasElement): void;
}

/** `toggle` asks the game to enter or leave; `onShutter` fires when a photo is saved. */
export function createPhotoSession(toggle: () => void, onShutter?: () => void): PhotoSession {
  const lens = createPhotoCamera();
  const codes = new Set<string>();
  const readPad = browserPad();
  let before: readonly boolean[] = [];
  let filter: FilterId = 'natural';
  let wanted = false;
  let cockpit = false;

  const pick = (next: FilterId): void => {
    filter = next;
    setFilter(next);
    panel.choose(next);
  };
  const panel = createPanel({
    lens: (mm) => lens.set({ ...lens.pose, fov: fovOfLens(mm) }),
    tilt: (roll) => lens.set(tilt({ ...lens.pose, roll: 0 }, roll)),
    filter: pick,
    save: () => { wanted = true; },
    done: toggle,
  });

  const open = document.createElement('button');
  open.id = 'open-photo';
  open.type = 'button';
  open.className = 'plain';
  open.innerHTML = 'Photo mode <kbd>O</kbd>';
  open.addEventListener('click', toggle);
  element('open-garage').after(open);

  addEventListener('keydown', (event) => {
    if (event.metaKey) codes.clear();
    if (!lens.active || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    // Arrows belong to a focused slider or filter, Enter to a focused button.
    if (target instanceof HTMLInputElement && event.code.startsWith('Arrow')) return;
    if (event.code in KEYS) {
      event.preventDefault();
      codes.add(event.code);
    } else if (event.code === 'KeyH' && !event.repeat) {
      panel.toggle();
    } else if (event.code === 'Enter' && !event.repeat && !(target instanceof HTMLButtonElement)) {
      event.preventDefault();
      wanted = true;
    }
  });
  addEventListener('keyup', (event) => codes.delete(event.code));
  addEventListener('blur', () => codes.clear());

  /** Returns false once a button has left photo mode. */
  const buttons = (pad: PadLike | null): boolean => {
    const now = pad?.buttons.map((b) => b.pressed) ?? [];
    const pressed = (i: number): boolean => now[i] === true && before[i] !== true;
    // Back acts on release, so the menu underneath does not see it held.
    const left = before[PAD.back] === true && now[PAD.back] !== true && pad !== null;
    if (pressed(PAD.save)) wanted = true;
    if (pressed(PAD.hide)) panel.toggle();
    if (pressed(PAD.previous)) pick(cycleFilter(filter, -1));
    if (pressed(PAD.next)) pick(cycleFilter(filter, 1));
    before = now;
    if (left) toggle();
    return !left;
  };

  return {
    get active() { return lens.active; },
    get inCabin() { return cockpit && lens.travelled() < SEAT; },
    enter(camera, inside) {
      lens.enter(camera);
      cockpit = inside;
      codes.clear();
      wanted = false;
      // A button already down (the one that opened photo mode) is not a new press.
      before = readPad()?.buttons.map((b) => b.pressed) ?? [];
      panel.show();
      pick(filter);
      panel.update(lens.pose);
    },
    leave(camera) {
      lens.leave(camera);
      codes.clear();
      wanted = false;
      panel.hide();
    },
    frame(camera, dt, focus, ground) {
      if (!lens.active) return;
      const pad = readPad();
      panel.gamepad(pad !== null);
      if (!buttons(pad)) return;
      lens.set(steer(lens.pose, held(codes, pad), dt, { focus, ground }));
      applyPose(camera, lens.pose);
      panel.update(lens.pose);
    },
    look(yaw, pitch) {
      lens.set(turn(lens.pose, yaw, -pitch));
    },
    zoom(steps) {
      lens.set(zoom(lens.pose, steps));
    },
    drawn(canvas) {
      if (!wanted) return;
      wanted = false;
      onShutter?.();
      savePhoto(canvas, photoName(new Date())).then(
        (name) => panel.status(`Saved ${name}`),
        (error) => {
          console.error('The photo could not be saved.', error);
          panel.status('The photo couldn’t be saved. Try again.');
        },
      );
    },
  };
}
