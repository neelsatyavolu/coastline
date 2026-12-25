/**
 * Time of day and weather as data. Golden is the photographed sunset as it was
 * built and is not described here: applying it restores what the stage had.
 * No preset moves the sun, because the terrain shadows are baked from its
 * direction; dusk and night light the scene from the same bearing instead
 * (the afterglow, then the moon).
 */
import { patrolRoad } from '../roadProfile';

export type ConditionsId = 'golden' | 'dusk' | 'night' | 'rain' | 'fog';

export const CONDITIONS: readonly ConditionsId[] = ['golden', 'dusk', 'night', 'rain', 'fog'];

export type Rgb = readonly [number, number, number];

/** A sky drawn from scratch instead of the photograph. Colours are linear HDR. */
export interface SkyLook {
  readonly zenith: Rgb;
  readonly horizon: Rgb;
  /** Light low over the sun's bearing, after it has set. */
  readonly glow: Rgb;
  /** 0 keeps the glow tight to the bearing, 1 spreads it round the horizon. */
  readonly glowSpread: number;
  readonly stars: number;
  /** Strength of the moon, drawn where the light comes from. */
  readonly moon: number;
  /** Share of the sky under cloud. */
  readonly cloud: number;
  readonly cloudLit: Rgb;
  readonly cloudShade: Rgb;
}

export interface Haze {
  readonly near: Rgb;
  readonly sun: Rgb;
  readonly blue: Rgb;
  readonly glow: Rgb;
  readonly density: number;
  /** Metres of clear air before the haze begins. */
  readonly start: number;
  /** Share of a surface still seen through the thickest haze. */
  readonly floor: number;
  /** Sea fog banks and cloud shadows, 0 to switch off. */
  readonly bank: number;
}

export interface Preset {
  /** The directional light, from the fixed sun direction. */
  readonly light: { readonly colour: Rgb; readonly intensity: number };
  /** Multiplies the scene's reflections and ambient light. */
  readonly environment: number;
  readonly sky: SkyLook;
  readonly haze: Haze;
  /** Multiplies the camera exposure. */
  readonly exposure: number;
  /** Sun glare and shafts: 0 when there is no sun to see. */
  readonly glare: number;
  /** Shifts dark tones towards night vision: blue and grey. */
  readonly night: number;
  /** How far a town's lamps, windows and signs are on. */
  readonly city: number;
  /** Water standing on the road. */
  readonly wet: number;
  readonly rain: number;
  /** Headlamps and tail lamps on every vehicle. */
  readonly lamps: number;
  /** Water and haze in the air that show the headlamp beams. */
  readonly scatter: number;
  /** The light's glitter on the sea, as a share of the light colour. */
  readonly glitter: number;
}

const DUSK: Preset = {
  light: { colour: [1, 0.5, 0.42], intensity: 0.85 },
  environment: 0.46,
  sky: {
    zenith: [0.025, 0.045, 0.13], horizon: [0.2, 0.16, 0.24], glow: [1.25, 0.42, 0.12], glowSpread: 0.35,
    stars: 0.18, moon: 0, cloud: 0.35, cloudLit: [0.9, 0.36, 0.24], cloudShade: [0.07, 0.06, 0.11],
  },
  haze: {
    near: [0.13, 0.12, 0.19], sun: [0.75, 0.32, 0.14], blue: [0.07, 0.08, 0.15], glow: [0.5, 0.16, 0.04],
    density: 0.0006, start: 60, floor: 0.06, bank: 0.7,
  },
  exposure: 1.4, glare: 0, night: 0.3, city: 0.75, wet: 0, rain: 0, lamps: 1, scatter: 0.12, glitter: 0.3,
};

/** A town's glow on its own sky: its nights are lighter than those on the open coast. */
const NIGHT_GLOW = patrolRoad ? 1.5 : 1;

const NIGHT: Preset = {
  light: { colour: [0.55, 0.68, 1], intensity: 0.42 * NIGHT_GLOW },
  environment: 0.22 * NIGHT_GLOW,
  sky: {
    zenith: [0.004, 0.007, 0.018], horizon: [0.018, 0.026, 0.05], glow: [0.05, 0.06, 0.1], glowSpread: 0.6,
    stars: 1, moon: 1, cloud: 0.22, cloudLit: [0.09, 0.1, 0.13], cloudShade: [0.006, 0.008, 0.014],
  },
  haze: {
    near: [0.02, 0.028, 0.05], sun: [0.05, 0.06, 0.09], blue: [0.012, 0.018, 0.036], glow: [0.04, 0.045, 0.06],
    density: 0.0005, start: 60, floor: 0.06, bank: 0.5,
  },
  exposure: 1.9, glare: 0, night: 1, city: 1, wet: 0, rain: 0, lamps: 1, scatter: 0.22, glitter: 0.4,
};

const RAIN: Preset = {
  light: { colour: [0.72, 0.78, 0.88], intensity: 0.9 },
  environment: 0.55,
  sky: {
    zenith: [0.16, 0.18, 0.21], horizon: [0.3, 0.32, 0.35], glow: [0.36, 0.34, 0.33], glowSpread: 0.8,
    stars: 0, moon: 0, cloud: 1, cloudLit: [0.32, 0.34, 0.37], cloudShade: [0.1, 0.11, 0.13],
  },
  haze: {
    near: [0.25, 0.27, 0.3], sun: [0.3, 0.31, 0.33], blue: [0.2, 0.23, 0.27], glow: [0, 0, 0],
    density: 0.0032, start: 25, floor: 0.03, bank: 0.3,
  },
  exposure: 1.12, glare: 0, night: 0.15, city: 0.6, wet: 1, rain: 1, lamps: 1, scatter: 0.7, glitter: 0.03,
};

const FOG: Preset = {
  light: { colour: [0.85, 0.86, 0.88], intensity: 1.1 },
  environment: 0.75,
  sky: {
    zenith: [0.46, 0.48, 0.51], horizon: [0.49, 0.5, 0.53], glow: [0.3, 0.27, 0.22], glowSpread: 0.25,
    stars: 0, moon: 0, cloud: 0.3, cloudLit: [0.52, 0.53, 0.55], cloudShade: [0.43, 0.45, 0.48],
  },
  haze: {
    near: [0.47, 0.49, 0.52], sun: [0.58, 0.56, 0.53], blue: [0.42, 0.45, 0.49], glow: [0.06, 0.05, 0.03],
    density: 0.017, start: 4, floor: 0, bank: 1.6,
  },
  exposure: 1.05, glare: 0, night: 0, city: 0.4, wet: 0.35, rain: 0, lamps: 1, scatter: 1.2, glitter: 0.04,
};

export const PRESETS: Readonly<Record<Exclude<ConditionsId, 'golden'>, Preset>> = {
  dusk: DUSK, night: NIGHT, rain: RAIN, fog: FOG,
};

/** Share of the tyres' dry grip left on the road surface. */
export function gripFor(id: ConditionsId): number {
  return id === 'rain' ? 0.8 : id === 'fog' ? 0.95 : 1;
}

/** Reads `?conditions=` for testing; anything unknown is golden. */
export function conditionsFromQuery(search: string): ConditionsId {
  const wanted = new URLSearchParams(search).get('conditions');
  return CONDITIONS.find((id) => id === wanted) ?? 'golden';
}
