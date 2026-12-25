import { DRIVE_STYLE_IDS, type DriveStyleId } from '../car/driveStyle';
import type { Assist } from '../car/physics';
import type { Transmission } from '../car/drivetrain';
import type { Quality } from '../render/quality';
import type { TrafficLevel } from '../traffic/sim/state';
import { CONDITIONS, type ConditionsId } from '../world/conditions/presets';
import { clamp01 } from './math';

export interface Preferences {
  readonly assist: Assist;
  readonly transmission: Transmission;
  readonly units: 'mph' | 'kmh';
  readonly quality: Quality;
  /** How often the picture is drawn: with every refresh of the display, or 60 times a second. */
  readonly frameRate: 'display' | '60';
  readonly volume: number;
  readonly sirenVolume: number;
  readonly traffic: TrafficLevel;
  /** Time of day and weather. */
  readonly conditions: ConditionsId;
  /** Whether knocks mark the car. */
  readonly damage: 'on' | 'off';
  /** How the car drives while it drives itself. */
  readonly selfDrive: DriveStyleId;
}

export const DEFAULTS: Preferences = {
  assist: 'full', transmission: 'auto', units: 'mph', quality: 'auto', volume: 0.8, traffic: 'light', conditions: 'golden',
  damage: 'on', sirenVolume: 1, selfDrive: 'standard', frameRate: 'display',
};

const KEY = 'coastline.preferences';

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

/** Accepts anything (stored data is untrusted) and returns valid preferences. */
export function parsePreferences(raw: unknown): Preferences {
  const data = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const volume = Number(data.volume);
  const sirenVolume = Number(data.sirenVolume);
  return {
    assist: oneOf(data.assist, ['full', 'sport', 'off'], DEFAULTS.assist),
    transmission: oneOf(data.transmission, ['auto', 'manual'], DEFAULTS.transmission),
    units: oneOf(data.units, ['mph', 'kmh'], DEFAULTS.units),
    quality: oneOf(data.quality, ['auto', 'high', 'low'], DEFAULTS.quality),
    frameRate: oneOf(data.frameRate, ['display', '60'], DEFAULTS.frameRate),
    sirenVolume: Number.isFinite(sirenVolume) ? clamp01(sirenVolume) : DEFAULTS.sirenVolume,
    volume: Number.isFinite(volume) ? clamp01(volume) : DEFAULTS.volume,
    traffic: oneOf(data.traffic, ['off', 'light', 'busy'], DEFAULTS.traffic),
    conditions: oneOf(data.conditions, CONDITIONS, DEFAULTS.conditions),
    damage: oneOf(data.damage, ['on', 'off'], DEFAULTS.damage),
    selfDrive: oneOf(data.selfDrive, DRIVE_STYLE_IDS, DEFAULTS.selfDrive),
  };
}

/** Mute outlasts changes to other settings; only moving the sound slider ends it. */
export const staysMuted = (muted: boolean, previousVolume: number, nextVolume: number): boolean =>
  muted && previousVolume === nextVolume;

export function loadPreferences(): Preferences {
  try {
    return parsePreferences(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch (error) {
    console.warn('Saved settings were unreadable; using the defaults.', error);
    return DEFAULTS;
  }
}

export function savePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch (error) {
    console.warn("Settings couldn't be saved in this browser.", error);
  }
}
