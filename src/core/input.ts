/** Keyboard and gamepad driving, and mouse look. */
import type { Controls } from '../car/physics';
import { browserPad, createGamepadDriver, type Hands } from './gamepad';

export type Action =
  | 'targetPrev' | 'targetNext' | 'spikes' | 'roadblock'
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
  KeyZ: 'targetPrev', KeyX: 'targetNext',
  KeyB: 'spikes', KeyG: 'roadblock',
  KeyO: 'photo',
  KeyT: 'warp',
  KeyV: 'pit',
  Digit1: 'view1', Digit2: 'view2', Digit3: 'view3', Digit4: 'view4', Digit5: 'view5', Digit6: 'view6', Digit7: 'view7',
};

/** Controls that Enter presses itself: it is theirs while one has the focus. */
const PRESSABLE = 'button, a[href], input, select, textarea, summary';

/** Work from any screen, the pause sheet included. */
const ALWAYS = new Set<Action>(['menu', 'fullscreen', 'photo']);

const DRIVING = new Set<string>([...Object.values(HELD).flat(), 'KeyQ', 'KeyE', 'KeyJ']);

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
  readonly horn: boolean;
  /** True while the game, not a menu, owns the keyboard and pad. */
  driving: boolean;
  release(): void;
}

export function createInput(
  surface: HTMLElement,
  on: {
    action(a: Action): void;
    look(yaw: number, pitch: number): void;
    zoom(steps: number): void;
    /** Identify a moving target on press, then commit on release if it was a tap. */
    pick?(clientX: number, clientY: number): (() => void) | undefined;
    /** The thumbs on a touch screen's controls, which have the car while they are down. */
    thumbs?(): Hands | null;
  },
): Input {
  const held = new Set<string>();
  let up = false;
  let down = false;
  let driving = false;
  let padHorn = false;
  let drag: { id: number; x: number; y: number; pick?: () => void } | null = null;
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
  addEventListener('blur', () => { held.clear(); drag = null; });

  surface.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary) return;
    const { clientX: x, clientY: y } = event;
    const pick = driving && event.button === 0 ? on.pick?.(x, y) : undefined;
    drag = { id: event.pointerId, x, y, pick };
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (drag.pick && Math.hypot(dx, dy) <= 5) return;
    drag.pick = undefined;
    on.look(dx * -0.005, dy * 0.004);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  for (const end of ['pointerup', 'pointercancel'] as const) {
    surface.addEventListener(end, (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (end === 'pointerup' && driving && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 5) drag.pick?.();
      drag = null;
    });
  }
  surface.addEventListener('wheel', (event) => {
    event.preventDefault();
    if (drag) drag.pick = undefined;
    on.zoom(Math.sign(event.deltaY));
  }, { passive: false });

  return {
    get horn() { return driving && (held.has('KeyJ') || padHorn); },
    read() {
      // The pad has no events, so its buttons are noticed here, once a frame.
      const pad = readPad();
      padHorn = !!pad?.buttons[10]?.pressed;
      for (const action of gamepad.poll(pad)) {
        if (driving || ALWAYS.has(action)) on.action(action);
      }
      const keys = controlsFrom(held, up, down);
      up = down = false;
      const controls = gamepad.drive(keys);
      const thumbs = driving ? on.thumbs?.() : null;
      if (thumbs) return { ...controls, ...thumbs, analogue: true };
      return driving ? controls : keys;
    },
    get driving() { return driving; },
    set driving(next: boolean) {
      driving = next;
      if (!next) { held.clear(); drag = null; }
    },
    release() { held.clear(); },
  };
}
