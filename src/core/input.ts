/** Keyboard and gamepad driving, and mouse look. */
import type { Controls } from '../car/physics';
import { browserPad, createGamepadDriver } from './gamepad';

export type Action =
  | 'camera' | 'reset' | 'autopilot' | 'driveStyle' | 'mute' | 'hud' | 'fullscreen' | 'menu' | 'race' | 'photo' | 'warp' | 'pit'
  | `view${1 | 2 | 3 | 4 | 5 | 6 | 7}`;

const HELD = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
} as const;

const PRESSED: Record<string, Action> = {
  KeyC: 'camera', KeyR: 'reset', KeyP: 'autopilot', KeyN: 'driveStyle', KeyM: 'mute', KeyH: 'hud', KeyF: 'fullscreen', Escape: 'menu',
  Enter: 'race', NumpadEnter: 'race',
  KeyO: 'photo',
  KeyT: 'warp',
  KeyV: 'pit',
  Digit1: 'view1', Digit2: 'view2', Digit3: 'view3', Digit4: 'view4', Digit5: 'view5', Digit6: 'view6', Digit7: 'view7',
};

/** Controls that Enter presses itself: it is theirs while one has the focus. */
const PRESSABLE = 'button, a[href], input, select, textarea, summary';

/** Work from any screen, the pause sheet included. */
const ALWAYS = new Set<Action>(['menu', 'fullscreen', 'photo']);

const DRIVING = new Set<string>([...Object.values(HELD).flat(), 'KeyQ', 'KeyE']);

/** Turns the set of held keys into pedal and wheel positions. */
export function controlsFrom(held: ReadonlySet<string>, shiftUp: boolean, shiftDown: boolean): Controls {
  const any = (codes: readonly string[]): boolean => codes.some((c) => held.has(c));
  return {
    steer: (any(HELD.right) ? 1 : 0) - (any(HELD.left) ? 1 : 0),
    throttle: any(HELD.throttle) ? 1 : 0,
    brake: any(HELD.brake) ? 1 : 0,
    handbrake: any(HELD.handbrake),
    shiftUp,
    shiftDown,
  };
}

export interface Input {
  /**
   * Pedals and wheel now, from the keys or a gamepad; shift presses are consumed
   * by this call, and gamepad buttons raise their actions during it.
   */
  read(): Controls;
  /** True while the game, not a menu, owns the keyboard and pad. */
  driving: boolean;
  release(): void;
}

export function createInput(
  surface: HTMLElement,
  on: { action(a: Action): void; look(yaw: number, pitch: number): void; zoom(steps: number): void },
): Input {
  const held = new Set<string>();
  let up = false;
  let down = false;
  let driving = false;
  let drag: { x: number; y: number } | null = null;
  const gamepad = createGamepadDriver();
  const readPad = browserPad();

  addEventListener('keydown', (event) => {
    // macOS drops key releases while Command is down, which would jam a pedal.
    if (event.metaKey) held.clear();
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const action = PRESSED[event.code];
    if (action === 'race' && (event.target as Partial<Element> | null)?.closest?.(PRESSABLE)) return;
    if (action && (driving || ALWAYS.has(action))) {
      if (!event.repeat) on.action(action);
      event.preventDefault();
      return;
    }
    if (!driving || !DRIVING.has(event.code)) return;
    // Stops arrows and space from scrolling or pressing a focused button.
    event.preventDefault();
    if (!event.repeat && event.code === 'KeyE') up = true;
    if (!event.repeat && event.code === 'KeyQ') down = true;
    held.add(event.code);
  });
  addEventListener('keyup', (event) => held.delete(event.code));
  addEventListener('blur', () => held.clear());

  surface.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY };
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointermove', (event) => {
    if (!drag) return;
    on.look((event.clientX - drag.x) * -0.005, (event.clientY - drag.y) * 0.004);
    drag = { x: event.clientX, y: event.clientY };
  });
  for (const end of ['pointerup', 'pointercancel'] as const) {
    surface.addEventListener(end, () => { drag = null; });
  }
  surface.addEventListener('wheel', (event) => {
    event.preventDefault();
    on.zoom(Math.sign(event.deltaY));
  }, { passive: false });

  return {
    read() {
      // The pad has no events, so its buttons are noticed here, once a frame.
      for (const action of gamepad.poll(readPad())) {
        if (driving || ALWAYS.has(action)) on.action(action);
      }
      const keys = controlsFrom(held, up, down);
      up = down = false;
      const controls = gamepad.drive(keys);
      return driving ? controls : keys;
    },
    get driving() { return driving; },
    set driving(next: boolean) {
      driving = next;
      if (!next) held.clear();
    },
    release() { held.clear(); },
  };
}
