/**
 * Gamepad driving in the browser's standard mapping: left stick to steer,
 * triggers for the pedals, A handbrake, bumpers to shift, Y camera, X back onto
 * the road, B to race a rival stopped beside and Start for the menu. The keyboard and the pad share the car: a
 * held driving key wins, otherwise whichever was used last has it.
 */
import type { Controls } from '../car/physics';
import { clamp } from './math';
import type { Action } from './input';

export const DEADZONE = 0.12;
/** How far a trigger may tremble either side of where it rests without moving the pedal. */
const PEDAL_SLACK = 0.03;
/** Some triggers stop a hair short of 1; from here up the pedal is on the floor. */
const PEDAL_FLOOR = 0.98;

const BUTTON = {
  handbrake: 0, race: 1, reset: 2, camera: 3, shiftDown: 4, shiftUp: 5, brake: 6, throttle: 7, menu: 9,
  dpadUp: 12, dpadDown: 13, dpadLeft: 14, dpadRight: 15,
} as const;
const PRESSES: ReadonlyArray<readonly [number, Action]> = [
  [BUTTON.camera, 'camera'], [BUTTON.reset, 'reset'], [BUTTON.race, 'race'], [BUTTON.menu, 'menu'],
  [BUTTON.dpadLeft, 'targetPrev'], [BUTTON.dpadRight, 'targetNext'],
  [BUTTON.dpadUp, 'roadblock'], [BUTTON.dpadDown, 'spikes'],
];

/** The parts of a browser `Gamepad` that are read. */
export interface PadLike {
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: ReadonlyArray<number>;
  readonly buttons: ReadonlyArray<{ readonly pressed: boolean; readonly value: number }>;
}

/** Zero within the dead zone, the rest stretched over the whole range. */
export function deadzone(value: number): number {
  const size = Math.abs(value);
  if (!(size > DEADZONE)) return 0;
  return Math.sign(value) * Math.min(1, (size - DEADZONE) / (1 - DEADZONE));
}

export function activePad(pads: ReadonlyArray<PadLike | null>): PadLike | null {
  return pads.find((pad): pad is PadLike => pad !== null && pad.connected && pad.mapping === 'standard') ?? null;
}

/**
 * Returns a reader of the pad in use, or of null. Browsers may refuse to list
 * pads (a permissions policy in a frame); that is said once and driving goes on.
 */
export function browserPad(): () => PadLike | null {
  let refused = false;
  return () => {
    if (refused) return null;
    try {
      return activePad(globalThis.navigator?.getGamepads?.() ?? []);
    } catch (error) {
      refused = true;
      console.warn('Gamepads are unavailable here.', error);
      return null;
    }
  };
}

/** The pedal position for a trigger now at `raw`, given where the pedal was. */
function pedal(was: number, raw: number): number {
  if (raw <= 0) return 0;
  if (raw >= PEDAL_FLOOR) return 1;
  return clamp(was, raw - PEDAL_SLACK, raw + PEDAL_SLACK);
}

export interface GamepadDriver {
  /** Reads the pad, once a frame; returns the buttons newly pressed as game actions. */
  poll(pad: PadLike | null): readonly Action[];
  /**
   * What to drive with: `keys` itself while the keyboard has the car, the pad's
   * analogue positions while the pad does. Consumes the bumper presses.
   */
  drive(keys: Controls): Controls;
}

export interface Hands {
  readonly steer: number;
  readonly throttle: number;
  readonly brake: number;
  readonly handbrake: boolean;
}

const RESTING: Hands = { steer: 0, throttle: 0, brake: 0, handbrake: false };

const busy = (c: Hands): boolean => c.steer !== 0 || c.throttle !== 0 || c.brake !== 0 || c.handbrake;

export function createGamepadDriver(): GamepadDriver {
  let hands = RESTING;
  let before: readonly boolean[] = [];
  let up = false;
  let down = false;
  let present = false;
  let inUse = false;

  return {
    poll(pad) {
      present = pad !== null;
      if (!pad) {
        hands = RESTING;
        before = [];
        up = down = inUse = false;
        return [];
      }
      const held = pad.buttons.map((b) => b.pressed);
      const newly = (index: number): boolean => held[index] === true && before[index] !== true;
      up ||= newly(BUTTON.shiftUp);
      down ||= newly(BUTTON.shiftDown);
      hands = {
        steer: deadzone(pad.axes[0] ?? 0),
        throttle: pedal(hands.throttle, deadzone(pad.buttons[BUTTON.throttle]?.value ?? 0)),
        brake: pedal(hands.brake, deadzone(pad.buttons[BUTTON.brake]?.value ?? 0)),
        handbrake: held[BUTTON.handbrake] === true,
      };
      const actions = PRESSES.filter(([index]) => newly(index)).map(([, action]) => action);
      before = held;
      return actions;
    },
    drive(keys) {
      const shiftUp = keys.shiftUp || up;
      const shiftDown = keys.shiftDown || down;
      if (busy(keys)) inUse = false;
      else if (present && (busy(hands) || up || down)) inUse = true;
      up = down = false;
      if (inUse) return { ...hands, shiftUp, shiftDown, analogue: true };
      if (shiftUp === keys.shiftUp && shiftDown === keys.shiftDown) return keys;
      return { ...keys, shiftUp, shiftDown };
    },
  };
}
