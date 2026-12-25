/** Acoustic recipes for Coastline cars, linked directly to src/car/catalog. */

import { carById } from '../../car/catalog';
import type { CarId, CarSpec } from '../../car/catalog/types';

export type PowertrainKind = 'ice' | 'hybrid' | 'ev';
export type CrankKind = 'cross-plane' | 'flat-plane' | 'v12-60' | 'v6-60' | 'v6-120' | 'flat-6' | 'i6' | 'electric';
export type BovKind = 'none' | 'muffled' | 'whoosh' | 'wastegate' | 'flutter' | 'antilag';

export interface FormantSpec {
  readonly freqHz: number;
  readonly q: number;
  readonly gainDb: number;
}

export interface TurboSpec {
  readonly minHz: number;
  readonly maxHz: number;
  readonly gain: number;
  readonly spoolUpSec: number;
  readonly spoolDownSec: number;
  readonly rushGain: number;
  readonly bovKind: BovKind;
  readonly bovGain: number;
}

export interface SuperchargerSpec {
  readonly orderPerRpm: number;
  readonly q: number;
  readonly gain: number;
  readonly h2Gain: number;
}

export interface GearWhineSpec {
  readonly hzPerMps: number;
  readonly gain: number;
  readonly h2Gain: number;
}

export interface HybridMotorSpec {
  readonly minHz: number;
  readonly maxHz: number;
  readonly gain: number;
  readonly lowRpmBias: number;
}

export interface EvMotorSpec {
  readonly kind: 'taycan' | 'nevera';
  readonly orders: readonly [number, number, number, number];
  readonly orderGains: readonly [number, number, number, number];
  readonly detune: readonly [number, number, number, number];
  readonly pan: readonly [number, number, number, number];
  readonly formants: readonly [FormantSpec, FormantSpec];
  readonly highpassHz: number;
  readonly lowpassHz: number;
  readonly inverterHz: number;
  readonly inverterGain: number;
  readonly regenGain: number;
  readonly mechAirGain: number;
  readonly satDrive: number;
  readonly shiftThump: boolean;
}

export interface EngineRecipe {
  readonly id: CarId;
  readonly spec: CarSpec;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly gears: readonly number[];
  readonly finalDrive: number;
  readonly wheelRadius: number;
  readonly shiftSeconds: number;

  readonly powertrain: PowertrainKind;
  readonly cylinders: number;
  readonly crank: CrankKind;
  readonly bankPattern: readonly number[];
  readonly cylGains: readonly number[];

  readonly pipeHz: readonly [number, number];
  readonly pipeFeedback: number;
  readonly pipeLpHz: number;
  readonly bankSpread: number;
  readonly pulseGain: number;
  readonly pulseDecayMs: number;
  /** Firing-synced turbulent exhaust gas modulation (key to mechanical roar vs. synth tone). */
  readonly exhaustGrit: number;
  /** Subtle crank-locked harmonic bed mix (provides chesty fundamental without turning into a siren). */
  readonly harmonicMix: number;
  readonly idleLope: number;
  readonly revSlew: number;

  /** Phase-locked harmonic bed weights: [0.5x crank, 1.5x crank, 1x fire, 2x fire, 3x fire, 4x fire]. */
  readonly harmonics: readonly [number, number, number, number, number, number];
  readonly satDriveOn: number;
  readonly satDriveOff: number;
  readonly satAsym: number;

  readonly formants: readonly [FormantSpec, FormantSpec, FormantSpec, FormantSpec];
  readonly intakeBaseHz: number;
  readonly intakeSlopePerRpm: number;
  readonly intakeQ: number;
  readonly intakeGain: number;
  readonly headerFireMult: number;
  readonly headerQ: number;
  readonly headerGain: number;

  readonly wotLpHz: number;
  readonly offLpHz: number;
  readonly gasNoiseGain: number;
  readonly overrunHollowGain: number;

  readonly turbo?: TurboSpec;
  readonly supercharger?: SuperchargerSpec;
  readonly gearWhine?: GearWhineSpec;
  readonly hybridMotor?: HybridMotorSpec;
  readonly ev?: EvMotorSpec;

  readonly shiftCutMs: number;
  readonly shiftBark: number;
  readonly shiftClack: number;
  readonly overrunRate: number;
  readonly overrunGain: number;
  readonly overrunToneHz: number;
  readonly masterGain: number;
  /** Additional body makeup multiplier at zero load (applied as 1 + offWeight * offLoadMakeup). */
  readonly offLoadMakeup: number;
  /** Additional body makeup multiplier near idle at zero load (applied on top of offLoadMakeup). */
  readonly idleMakeup: number;
  /** Optional quadratic high-RPM intake boost toward redline (e.g. NA ITB howl near the limit). */
  readonly intakeHowl?: number;
}

const CROSS_PLANE_BANKS = [0, 1, 1, 0, 1, 0, 0, 1] as const;
const FLAT_PLANE_BANKS = [0, 1, 0, 1, 0, 1, 0, 1] as const;
const V12_BANKS = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1] as const;
const V6_BANKS = [0, 1, 0, 1, 0, 1] as const;
const FLAT6_BANKS = [0, 1, 0, 1, 0, 1] as const;

const V8_CROSS_GAINS = [1.14, 0.82, 1.18, 0.86, 0.94, 1.15, 0.80, 1.06] as const;
const V8_FLAT_GAINS = [1.04, 0.96, 1.05, 0.95, 1.02, 0.98, 1.03, 0.97] as const;
const V12_GAINS = [1.02, 0.98, 1.03, 0.97, 1.01, 0.99, 1.02, 0.98, 1.01, 0.99, 1.02, 0.98] as const;
const V6_GAINS = [1.08, 0.90, 1.10, 0.92, 1.04, 0.95] as const;
const V6_120_GAINS = [1.01, 0.99, 1.02, 0.98, 1.01, 0.99] as const;
const FLAT6_GAINS = [1.03, 0.97, 1.04, 0.96, 1.02, 0.98] as const;

const f = (freqHz: number, q: number, gainDb: number): FormantSpec => ({ freqHz, q, gainDb });

function catalogFields(id: CarId) {
  const spec = carById(id).spec;
  return {
    id, spec, idleRpm: spec.idleRpm, redlineRpm: spec.redlineRpm,
    gears: spec.gears, finalDrive: spec.finalDrive, wheelRadius: spec.wheelRadius, shiftSeconds: spec.shiftSeconds,
    turbo: undefined as TurboSpec | undefined,
    supercharger: undefined as SuperchargerSpec | undefined,
    gearWhine: undefined as GearWhineSpec | undefined,
    hybridMotor: undefined as HybridMotorSpec | undefined,
    ev: undefined as EvMotorSpec | undefined,
    intakeHowl: 0,
  };
}

export const ENGINE_RECIPES: Readonly<Record<CarId, EngineRecipe>> = {
  // 1. Mercedes-AMG GT3: 6.2 L NA cross-plane V8 — raw barking race pipes, heavy lope, straight-cut dog-box
  gt3: {
    ...catalogFields('gt3'),
    powertrain: 'ice', cylinders: 8, crank: 'cross-plane', bankPattern: CROSS_PLANE_BANKS, cylGains: V8_CROSS_GAINS,
    pipeHz: [82, 97], pipeFeedback: 0.46, pipeLpHz: 1900, bankSpread: 0.24,
    pulseGain: 1.38, pulseDecayMs: 2.4, exhaustGrit: 0.74, harmonicMix: 0.24, idleLope: 0.14, revSlew: 1.15,
    harmonics: [0.48, 0.34, 0.56, 0.36, 0.22, 0.12],
    satDriveOn: 3.1, satDriveOff: 0.78, satAsym: 0.28,
    formants: [f(92, 1.5, 5.8), f(310, 1.7, 5.2), f(780, 1.9, 5.5), f(2150, 1.6, 3.2)],
    intakeBaseHz: 210, intakeSlopePerRpm: 0.12, intakeQ: 1.7, intakeGain: 0.40,
    headerFireMult: 1.5, headerQ: 2.0, headerGain: 0.32,
    wotLpHz: 4000, offLpHz: 340, gasNoiseGain: 0.20, overrunHollowGain: 0.46,
    gearWhine: { hzPerMps: 27, gain: 0.052, h2Gain: 0.013 },
    shiftCutMs: 55, shiftBark: 1.15, shiftClack: 0.95, overrunRate: 14, overrunGain: 0.85, overrunToneHz: 210,
    masterGain: 0.245, offLoadMakeup: 1.45, idleMakeup: -0.60,
  },

  // 2. Aston Martin Vanquish Volante: 5.2 L TT 60° V12 — silky, deep British GT baritone-to-tenor howl
  vanquish: {
    ...catalogFields('vanquish'),
    powertrain: 'ice', cylinders: 12, crank: 'v12-60', bankPattern: V12_BANKS, cylGains: V12_GAINS,
    pipeHz: [74, 80], pipeFeedback: 0.40, pipeLpHz: 1550, bankSpread: 0.15,
    pulseGain: 1.12, pulseDecayMs: 2.25, exhaustGrit: 0.52, harmonicMix: 0.28, idleLope: 0.025, revSlew: 0.90,
    harmonics: [0.02, 0.04, 0.68, 0.46, 0.28, 0.14],
    satDriveOn: 2.25, satDriveOff: 0.64, satAsym: 0.14,
    formants: [f(78, 1.4, 5.5), f(220, 1.6, 5.0), f(640, 1.8, 4.8), f(1750, 1.6, 2.8)],
    intakeBaseHz: 190, intakeSlopePerRpm: 0.10, intakeQ: 1.5, intakeGain: 0.32,
    headerFireMult: 1.5, headerQ: 2.2, headerGain: 0.34,
    wotLpHz: 4000, offLpHz: 350, gasNoiseGain: 0.18, overrunHollowGain: 0.38,
    turbo: { minHz: 2800, maxHz: 6800, gain: 0.026, spoolUpSec: 0.35, spoolDownSec: 0.45, rushGain: 0.07, bovKind: 'muffled', bovGain: 0.28 },
    shiftCutMs: 70, shiftBark: 0.42, shiftClack: 0.22, overrunRate: 8, overrunGain: 0.42, overrunToneHz: 165,
    masterGain: 0.215, offLoadMakeup: 1.70, idleMakeup: -0.55,
  },

  // 3. Lotus Emira V6: 3.5 L TVS supercharged 60° V6 — raspy odd-order mid-engine bark + mechanical SC whine
  emira: {
    ...catalogFields('emira'),
    powertrain: 'ice', cylinders: 6, crank: 'v6-60', bankPattern: V6_BANKS, cylGains: V6_GAINS,
    pipeHz: [110, 124], pipeFeedback: 0.44, pipeLpHz: 2300, bankSpread: 0.14,
    pulseGain: 1.28, pulseDecayMs: 2.5, exhaustGrit: 0.68, harmonicMix: 0.25, idleLope: 0.05, revSlew: 1.05,
    harmonics: [0.05, 0.24, 0.56, 0.44, 0.34, 0.20],
    satDriveOn: 2.65, satDriveOff: 0.68, satAsym: 0.20,
    formants: [f(115, 1.5, 4.2), f(390, 1.8, 5.5), f(1050, 2.0, 6.2), f(2600, 1.7, 4.2)],
    intakeBaseHz: 270, intakeSlopePerRpm: 0.14, intakeQ: 1.7, intakeGain: 0.44,
    headerFireMult: 2.0, headerQ: 2.1, headerGain: 0.38,
    wotLpHz: 5000, offLpHz: 320, gasNoiseGain: 0.19, overrunHollowGain: 0.40,
    supercharger: { orderPerRpm: 0.42, q: 9.0, gain: 0.092, h2Gain: 0.022 },
    shiftCutMs: 110, shiftBark: 0.35, shiftClack: 0.78, overrunRate: 10, overrunGain: 0.50, overrunToneHz: 260,
    masterGain: 0.220, offLoadMakeup: 1.65, idleMakeup: 2.80,
  },

  // 4. Porsche Taycan 4S: Dual-motor AWD EV, 2-speed — warm, grounded, pulsating Electric Sport Sound
  taycan: {
    ...catalogFields('taycan'),
    powertrain: 'ev', cylinders: 0, crank: 'electric', bankPattern: [], cylGains: [],
    pipeHz: [140, 148], pipeFeedback: 0, pipeLpHz: 2000, bankSpread: 0.25,
    pulseGain: 0, pulseDecayMs: 2, exhaustGrit: 0, harmonicMix: 0, idleLope: 0, revSlew: 2.0,
    harmonics: [0, 0, 0, 0, 0, 0], satDriveOn: 1.4, satDriveOff: 0.85, satAsym: 0.05,
    formants: [f(140, 1.4, 4.0), f(420, 1.6, 5.5), f(1100, 1.2, 1.5), f(2600, 1.0, -2.0)],
    intakeBaseHz: 200, intakeSlopePerRpm: 0, intakeQ: 1, intakeGain: 0,
    headerFireMult: 1, headerQ: 1, headerGain: 0, wotLpHz: 3400, offLpHz: 1800, gasNoiseGain: 0.045, overrunHollowGain: 0,
    ev: {
      kind: 'taycan',
      orders: [0.050, 0.075, 0.118, 0.12508],
      orderGains: [0.74, 0.22, 0.18, 0.16],
      detune: [1.0, 1.003, 0.997, 1.005],
      pan: [-0.20, 0.20, -0.34, 0.34],
      formants: [f(205, 1.1, 2.5), f(440, 1.1, 1.2)],
      highpassHz: 145, lowpassHz: 2700, inverterHz: 8000, inverterGain: 0.010, regenGain: 0.58,
      mechAirGain: 0.12, satDrive: 1.75, shiftThump: true,
    },
    shiftCutMs: 65, shiftBark: 0, shiftClack: 0.65, overrunRate: 0, overrunGain: 0, overrunToneHz: 200,
    masterGain: 0.42, offLoadMakeup: 0, idleMakeup: 0,
  },

  // 5. McLaren P1: 3.8 L TT flat-plane V8 + IPAS E-motor + loud roof snorkel suction + dramatic BOV whoosh
  p1: {
    ...catalogFields('p1'),
    powertrain: 'hybrid', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [98, 106], pipeFeedback: 0.42, pipeLpHz: 2150, bankSpread: 0.08,
    pulseGain: 1.18, pulseDecayMs: 2.15, exhaustGrit: 0.58, harmonicMix: 0.26, idleLope: 0.03, revSlew: 1.35,
    harmonics: [0.0, 0.0, 0.64, 0.42, 0.22, 0.10],
    satDriveOn: 2.55, satDriveOff: 0.66, satAsym: 0.15,
    formants: [f(96, 1.5, 5.4), f(330, 1.8, 5.6), f(920, 1.9, 4.2), f(2200, 1.6, 1.8)],
    intakeBaseHz: 320, intakeSlopePerRpm: 0.16, intakeQ: 1.5, intakeGain: 0.62,
    headerFireMult: 1.8, headerQ: 2.1, headerGain: 0.32,
    wotLpHz: 4200, offLpHz: 340, gasNoiseGain: 0.22, overrunHollowGain: 0.36,
    turbo: { minHz: 3000, maxHz: 8200, gain: 0.056, spoolUpSec: 0.22, spoolDownSec: 0.30, rushGain: 0.32, bovKind: 'whoosh', bovGain: 1.25 },
    hybridMotor: { minHz: 180, maxHz: 1350, gain: 0.135, lowRpmBias: 0.78 },
    shiftCutMs: 35, shiftBark: 0.85, shiftClack: 0.55, overrunRate: 14, overrunGain: 0.72, overrunToneHz: 360,
    masterGain: 0.220, offLoadMakeup: 1.75, idleMakeup: 0.70,
  },

  // 6. McLaren 765LT: 4.0 L TT flat-plane V8 — thin-wall titanium rasp, violent DCT bark, gunshot overrun
  '765lt': {
    ...catalogFields('765lt'),
    powertrain: 'ice', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [148, 159], pipeFeedback: 0.50, pipeLpHz: 3800, bankSpread: 0.10,
    pulseGain: 1.34, pulseDecayMs: 1.65, exhaustGrit: 0.88, harmonicMix: 0.22, idleLope: 0.04, revSlew: 1.45,
    harmonics: [0.0, 0.0, 0.42, 0.56, 0.48, 0.28],
    satDriveOn: 3.10, satDriveOff: 0.72, satAsym: 0.26,
    formants: [f(142, 1.8, 3.2), f(520, 2.2, 5.2), f(1520, 2.5, 7.2), f(3550, 2.1, 5.8)],
    intakeBaseHz: 340, intakeSlopePerRpm: 0.15, intakeQ: 1.9, intakeGain: 0.28,
    headerFireMult: 2.2, headerQ: 2.5, headerGain: 0.36,
    wotLpHz: 5400, offLpHz: 420, gasNoiseGain: 0.22, overrunHollowGain: 0.42,
    turbo: { minHz: 3600, maxHz: 9400, gain: 0.046, spoolUpSec: 0.19, spoolDownSec: 0.25, rushGain: 0.16, bovKind: 'wastegate', bovGain: 0.90 },
    shiftCutMs: 30, shiftBark: 1.35, shiftClack: 0.65, overrunRate: 18, overrunGain: 1.25, overrunToneHz: 420,
    masterGain: 0.200, offLoadMakeup: 1.95, idleMakeup: 1.25,
  },

  // 7. McLaren W1: 4.0 L TT flat-plane V8 (9,200 rpm!) + soaring radial-flux E-module, F1-adjacent scream
  w1: {
    ...catalogFields('w1'),
    powertrain: 'hybrid', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [144, 152], pipeFeedback: 0.46, pipeLpHz: 3700, bankSpread: 0.09,
    pulseGain: 1.22, pulseDecayMs: 1.55, exhaustGrit: 0.56, harmonicMix: 0.28, idleLope: 0.025, revSlew: 1.65,
    harmonics: [0.0, 0.0, 0.52, 0.58, 0.42, 0.28],
    satDriveOn: 2.8, satDriveOff: 0.62, satAsym: 0.20,
    formants: [f(145, 1.8, 2.2), f(520, 2.1, 5.5), f(1480, 2.4, 6.5), f(3600, 2.2, 4.8)],
    intakeBaseHz: 370, intakeSlopePerRpm: 0.18, intakeQ: 2.0, intakeGain: 0.42,
    headerFireMult: 2.5, headerQ: 2.5, headerGain: 0.38,
    wotLpHz: 5800, offLpHz: 390, gasNoiseGain: 0.18, overrunHollowGain: 0.34,
    turbo: { minHz: 4000, maxHz: 10000, gain: 0.056, spoolUpSec: 0.17, spoolDownSec: 0.23, rushGain: 0.18, bovKind: 'wastegate', bovGain: 0.72 },
    hybridMotor: { minHz: 320, maxHz: 2450, gain: 0.125, lowRpmBias: 0.25 },
    shiftCutMs: 25, shiftBark: 0.95, shiftClack: 0.58, overrunRate: 16, overrunGain: 0.76, overrunToneHz: 520,
    masterGain: 0.190, offLoadMakeup: 1.95, idleMakeup: 1.85,
  },

  // 8. Rimac Nevera R: Quad-motor AWD hyper-EV (20,000 RPM) — wide stereo choral turbine, smooth non-piercing
  nevera: {
    ...catalogFields('nevera'),
    powertrain: 'ev', cylinders: 0, crank: 'electric', bankPattern: [], cylGains: [],
    pipeHz: [260, 270], pipeFeedback: 0, pipeLpHz: 3000, bankSpread: 0.65,
    pulseGain: 0, pulseDecayMs: 2, exhaustGrit: 0, harmonicMix: 0, idleLope: 0, revSlew: 2.6,
    harmonics: [0, 0, 0, 0, 0, 0], satDriveOn: 1.55, satDriveOff: 0.9, satAsym: 0.06,
    formants: [f(260, 1.5, 3.5), f(980, 1.8, 6.5), f(2400, 1.4, 3.0), f(5200, 1.2, -2.0)],
    intakeBaseHz: 200, intakeSlopePerRpm: 0, intakeQ: 1, intakeGain: 0,
    headerFireMult: 1, headerQ: 1, headerGain: 0, wotLpHz: 4400, offLpHz: 2400, gasNoiseGain: 0.06, overrunHollowGain: 0,
    ev: {
      kind: 'nevera',
      orders: [0.085, 0.085, 0.170, 0.170],
      orderGains: [0.46, 0.46, 0.24, 0.24],
      detune: [0.991, 1.009, 0.986, 1.014],
      pan: [-0.72, 0.72, -0.45, 0.45],
      formants: [f(260, 1.5, 5.0), f(980, 1.7, 5.2)],
      highpassHz: 142, lowpassHz: 3500, inverterHz: 10000, inverterGain: 0.011, regenGain: 0.88,
      mechAirGain: 0.17, satDrive: 1.95, shiftThump: false,
    },
    shiftCutMs: 0, shiftBark: 0, shiftClack: 0, overrunRate: 0, overrunGain: 0, overrunToneHz: 200,
    masterGain: 0.38, offLoadMakeup: 0, idleMakeup: 0,
  },

  // 9. Koenigsegg One:1: 5.0 L TT cross-plane V8 — deep sub-bass thunder, huge 1.8 bar rush & booming stu-tu-tu flutter
  one1: {
    ...catalogFields('one1'),
    powertrain: 'ice', cylinders: 8, crank: 'cross-plane', bankPattern: CROSS_PLANE_BANKS, cylGains: V8_CROSS_GAINS,
    pipeHz: [68, 84], pipeFeedback: 0.50, pipeLpHz: 1350, bankSpread: 0.20,
    pulseGain: 1.40, pulseDecayMs: 2.8, exhaustGrit: 0.78, harmonicMix: 0.26, idleLope: 0.095, revSlew: 1.25,
    harmonics: [0.56, 0.38, 0.62, 0.30, 0.16, 0.07],
    satDriveOn: 2.95, satDriveOff: 0.72, satAsym: 0.24,
    formants: [f(80, 1.4, 8.5), f(250, 1.6, 6.2), f(820, 1.8, 2.8), f(2250, 1.6, 1.5)],
    intakeBaseHz: 175, intakeSlopePerRpm: 0.10, intakeQ: 1.5, intakeGain: 0.32,
    headerFireMult: 1.5, headerQ: 1.8, headerGain: 0.24,
    wotLpHz: 3700, offLpHz: 280, gasNoiseGain: 0.24, overrunHollowGain: 0.46,
    turbo: { minHz: 2400, maxHz: 7800, gain: 0.068, spoolUpSec: 0.25, spoolDownSec: 0.36, rushGain: 0.36, bovKind: 'flutter', bovGain: 1.45 },
    shiftCutMs: 45, shiftBark: 1.15, shiftClack: 0.55, overrunRate: 11, overrunGain: 1.15, overrunToneHz: 150,
    masterGain: 0.255, offLoadMakeup: 1.40, idleMakeup: -0.95,
  },

  // 10. Koenigsegg Jesko: 5.0 L TT flat-plane V8 — chesty 5.0L flat-plane roar, 2.2x rev slew, 15 ms LST snap, anti-lag
  jesko: {
    ...catalogFields('jesko'),
    powertrain: 'ice', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [92, 100], pipeFeedback: 0.45, pipeLpHz: 2550, bankSpread: 0.16,
    pulseGain: 1.28, pulseDecayMs: 1.85, exhaustGrit: 0.70, harmonicMix: 0.26, idleLope: 0.035, revSlew: 2.2,
    harmonics: [0.0, 0.0, 0.64, 0.48, 0.30, 0.16],
    satDriveOn: 2.9, satDriveOff: 0.68, satAsym: 0.19,
    formants: [f(98, 1.6, 6.2), f(340, 1.9, 6.0), f(1120, 2.0, 5.6), f(2900, 1.8, 3.8)],
    intakeBaseHz: 240, intakeSlopePerRpm: 0.15, intakeQ: 1.7, intakeGain: 0.44,
    headerFireMult: 2.0, headerQ: 2.2, headerGain: 0.38,
    wotLpHz: 5400, offLpHz: 350, gasNoiseGain: 0.23, overrunHollowGain: 0.40,
    turbo: { minHz: 2900, maxHz: 8800, gain: 0.056, spoolUpSec: 0.15, spoolDownSec: 0.22, rushGain: 0.26, bovKind: 'antilag', bovGain: 1.10 },
    shiftCutMs: 15, shiftBark: 0.90, shiftClack: 0.92, overrunRate: 15, overrunGain: 0.90, overrunToneHz: 270,
    masterGain: 0.200, offLoadMakeup: 1.75, idleMakeup: 0.65,
  },

  // 11. Porsche 911 GT3 RS (992): 4.0 L NA flat-6 (9,000 rpm) — hard metallic motorsport wail, 6-ITB intake howl, 22 ms PDK snap
  gt3rs: {
    ...catalogFields('gt3rs'),
    powertrain: 'ice', cylinders: 6, crank: 'flat-6', bankPattern: FLAT6_BANKS, cylGains: FLAT6_GAINS,
    pipeHz: [168, 179], pipeFeedback: 0.54, pipeLpHz: 4600, bankSpread: 0.26,
    pulseGain: 1.36, pulseDecayMs: 1.45, exhaustGrit: 0.62, harmonicMix: 0.30, idleLope: 0.04, revSlew: 1.85,
    harmonics: [0.0, 0.08, 0.50, 0.64, 0.56, 0.42],
    satDriveOn: 3.30, satDriveOff: 0.72, satAsym: 0.24,
    formants: [f(195, 2.0, 2.0), f(680, 2.3, 5.2), f(1850, 2.8, 7.6), f(4350, 2.4, 6.4)],
    intakeBaseHz: 290, intakeSlopePerRpm: 0.28, intakeQ: 2.8, intakeGain: 0.42,
    headerFireMult: 3.0, headerQ: 2.7, headerGain: 0.48,
    wotLpHz: 6800, offLpHz: 390, gasNoiseGain: 0.21, overrunHollowGain: 0.44,
    shiftCutMs: 22, shiftBark: 1.05, shiftClack: 0.72, overrunRate: 13, overrunGain: 0.68, overrunToneHz: 340,
    masterGain: 0.185, offLoadMakeup: 1.95, idleMakeup: 4.20, intakeHowl: 0.68,
  },

  // 12. Ferrari 296 GT3: 3.0 L TT 120° hot-V V6 (8,000 rpm) — "Piccolo V12" short race exhaust, straight-cut sequential whine & hard shifts
  f296: {
    ...catalogFields('f296'),
    powertrain: 'ice', cylinders: 6, crank: 'v6-120', bankPattern: V6_BANKS, cylGains: V6_120_GAINS,
    pipeHz: [128, 134], pipeFeedback: 0.49, pipeLpHz: 3100, bankSpread: 0.12,
    pulseGain: 1.32, pulseDecayMs: 1.75, exhaustGrit: 0.72, harmonicMix: 0.29, idleLope: 0.055, revSlew: 1.55,
    harmonics: [0.0, 0.02, 0.44, 0.68, 0.42, 0.22],
    satDriveOn: 2.95, satDriveOff: 0.72, satAsym: 0.22,
    formants: [f(135, 1.7, 3.8), f(450, 2.0, 6.2), f(1280, 2.3, 6.8), f(2950, 1.9, 3.6)],
    intakeBaseHz: 280, intakeSlopePerRpm: 0.16, intakeQ: 1.9, intakeGain: 0.36,
    headerFireMult: 2.0, headerQ: 2.5, headerGain: 0.46,
    wotLpHz: 4800, offLpHz: 360, gasNoiseGain: 0.23, overrunHollowGain: 0.46,
    turbo: { minHz: 3400, maxHz: 9200, gain: 0.054, spoolUpSec: 0.16, spoolDownSec: 0.24, rushGain: 0.22, bovKind: 'wastegate', bovGain: 0.85 },
    gearWhine: { hzPerMps: 35, gain: 0.068, h2Gain: 0.018 },
    shiftCutMs: 36, shiftBark: 1.25, shiftClack: 1.05, overrunRate: 15, overrunGain: 0.92, overrunToneHz: 310,
    masterGain: 0.200, offLoadMakeup: 1.75, idleMakeup: 1.0,
  },

  // 13. Toyota GR Supra GT300: 5.4 L NA cross-plane 2UR-G V8 (7,500 rpm) — short side-exit race bark, NA intake snarl, Hewland sequential whine & hard paddle shifts
  supra: {
    ...catalogFields('supra'),
    powertrain: 'ice', cylinders: 8, crank: 'cross-plane', bankPattern: CROSS_PLANE_BANKS, cylGains: V8_CROSS_GAINS,
    pipeHz: [128, 144], pipeFeedback: 0.52, pipeLpHz: 3400, bankSpread: 0.30,
    pulseGain: 1.34, pulseDecayMs: 1.65, exhaustGrit: 0.84, harmonicMix: 0.28, idleLope: 0.085, revSlew: 1.55,
    harmonics: [0.28, 0.38, 0.54, 0.62, 0.48, 0.30],
    satDriveOn: 3.25, satDriveOff: 0.74, satAsym: 0.25,
    formants: [f(152, 1.7, 3.0), f(490, 2.0, 5.8), f(1380, 2.3, 7.0), f(3250, 2.0, 5.0)],
    intakeBaseHz: 265, intakeSlopePerRpm: 0.21, intakeQ: 2.3, intakeGain: 0.46,
    headerFireMult: 2.0, headerQ: 2.5, headerGain: 0.46,
    wotLpHz: 5600, offLpHz: 380, gasNoiseGain: 0.24, overrunHollowGain: 0.48,
    gearWhine: { hzPerMps: 31, gain: 0.072, h2Gain: 0.020 },
    shiftCutMs: 38, shiftBark: 1.30, shiftClack: 1.12, overrunRate: 16, overrunGain: 1.02, overrunToneHz: 295,
    masterGain: 0.150, offLoadMakeup: 1.80, idleMakeup: 0.95, intakeHowl: 0.42,
  },
  // 14. Czinger 21C: 2.88 L TT flat-plane V8 (11,000 rpm) + front motors — high raspy race shriek, bright turbo whistle/flutter, low-speed EV whine, rapid hard dog-ring shifts
  czinger: {
    ...catalogFields('czinger'),
    powertrain: 'hybrid', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [176, 186], pipeFeedback: 0.47, pipeLpHz: 4600, bankSpread: 0.11,
    pulseGain: 1.15, pulseDecayMs: 1.32, exhaustGrit: 0.80, harmonicMix: 0.24, idleLope: 0.025, revSlew: 2.35,
    harmonics: [0.0, 0.0, 0.36, 0.64, 0.54, 0.40],
    satDriveOn: 2.85, satDriveOff: 0.60, satAsym: 0.23,
    formants: [f(188, 1.9, 1.2), f(670, 2.3, 5.0), f(1940, 2.6, 6.8), f(4350, 2.3, 5.4)],
    intakeBaseHz: 370, intakeSlopePerRpm: 0.22, intakeQ: 2.3, intakeGain: 0.34,
    headerFireMult: 2.5, headerQ: 2.6, headerGain: 0.36,
    wotLpHz: 6700, offLpHz: 405, gasNoiseGain: 0.22, overrunHollowGain: 0.35,
    turbo: { minHz: 4000, maxHz: 10000, gain: 0.064, spoolUpSec: 0.15, spoolDownSec: 0.22, rushGain: 0.24, bovKind: 'flutter', bovGain: 1.20 },
    hybridMotor: { minHz: 300, maxHz: 2300, gain: 0.135, lowRpmBias: 0.76 },
    gearWhine: { hzPerMps: 35, gain: 0.058, h2Gain: 0.016 },
    shiftCutMs: 18, shiftBark: 1.05, shiftClack: 1.12, overrunRate: 17, overrunGain: 0.90, overrunToneHz: 510,
    masterGain: 0.190, offLoadMakeup: 1.9, idleMakeup: 1.6,
  },

  // 15. Aston Martin Valkyrie: 6.5 L Cosworth NA V12 (11,100 rpm) + KERS — piercing clean 90s-F1 scream, huge roof-scoop intake howl, sharp overrun crackle, brutal single-clutch shifts
  valkyrie: {
    ...catalogFields('valkyrie'),
    powertrain: 'hybrid', cylinders: 12, crank: 'v12-60', bankPattern: V12_BANKS, cylGains: V12_GAINS,
    pipeHz: [196, 208], pipeFeedback: 0.52, pipeLpHz: 5100, bankSpread: 0.08,
    pulseGain: 1.14, pulseDecayMs: 1.20, exhaustGrit: 0.40, harmonicMix: 0.30, idleLope: 0.015, revSlew: 2.55,
    harmonics: [0.0, 0.0, 0.62, 0.68, 0.52, 0.38],
    satDriveOn: 2.55, satDriveOff: 0.60, satAsym: 0.12,
    formants: [f(212, 1.9, 1.8), f(780, 2.3, 5.6), f(2120, 2.7, 7.4), f(4450, 2.3, 5.7)],
    intakeBaseHz: 370, intakeSlopePerRpm: 0.27, intakeQ: 2.7, intakeGain: 0.56,
    headerFireMult: 2.0, headerQ: 2.7, headerGain: 0.44,
    wotLpHz: 7400, offLpHz: 410, gasNoiseGain: 0.18, overrunHollowGain: 0.34,
    hybridMotor: { minHz: 300, maxHz: 2200, gain: 0.095, lowRpmBias: 0.45 },
    gearWhine: { hzPerMps: 38, gain: 0.062, h2Gain: 0.017 },
    shiftCutMs: 36, shiftBark: 1.28, shiftClack: 1.12, overrunRate: 18, overrunGain: 1.05, overrunToneHz: 520,
    masterGain: 0.12, offLoadMakeup: 3.7, idleMakeup: 1.0, intakeHowl: 0.68,
  },

  // 16. Porsche 918 Spyder: 4.6 L NA flat-plane V8 (9,150 rpm) + dual motors — hard metallic top-exit LMP2 wail behind the cabin, eerie low-speed EV whine, crisp PDK crack
  '918': {
    ...catalogFields('918'),
    powertrain: 'hybrid', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [120, 129], pipeFeedback: 0.52, pipeLpHz: 4200, bankSpread: 0.19,
    pulseGain: 1.22, pulseDecayMs: 1.50, exhaustGrit: 0.68, harmonicMix: 0.27, idleLope: 0.035, revSlew: 2.05,
    harmonics: [0.0, 0.0, 0.56, 0.58, 0.44, 0.26],
    satDriveOn: 3.20, satDriveOff: 0.64, satAsym: 0.23,
    formants: [f(120, 1.7, 3.8), f(430, 2.1, 6.2), f(1320, 2.5, 6.8), f(3400, 2.2, 4.9)],
    intakeBaseHz: 280, intakeSlopePerRpm: 0.22, intakeQ: 2.3, intakeGain: 0.42,
    headerFireMult: 2.0, headerQ: 2.5, headerGain: 0.44,
    wotLpHz: 6300, offLpHz: 380, gasNoiseGain: 0.22, overrunHollowGain: 0.39,
    hybridMotor: { minHz: 195, maxHz: 1800, gain: 0.138, lowRpmBias: 0.80 },
    shiftCutMs: 24, shiftBark: 1.12, shiftClack: 0.60, overrunRate: 15, overrunGain: 0.90, overrunToneHz: 345,
    masterGain: 0.185, offLoadMakeup: 1.8, idleMakeup: 1.4, intakeHowl: 0.48,
  },

  // 17. Ferrari LaFerrari: 6.3 L NA 65° V12 (9,250 rpm) + HY-KERS — rich operatic V12 howl sharpening metallic past 7k, strong induction roar, crisp DCT shifts, overrun burble
  laferrari: {
    ...catalogFields('laferrari'),
    powertrain: 'hybrid', cylinders: 12, crank: 'v12-60', bankPattern: V12_BANKS, cylGains: V12_GAINS,
    pipeHz: [132, 140], pipeFeedback: 0.48, pipeLpHz: 4100, bankSpread: 0.12,
    pulseGain: 1.12, pulseDecayMs: 1.58, exhaustGrit: 0.46, harmonicMix: 0.30, idleLope: 0.025, revSlew: 2.15,
    harmonics: [0.0, 0.02, 0.66, 0.54, 0.44, 0.28],
    satDriveOn: 2.40, satDriveOff: 0.60, satAsym: 0.14,
    formants: [f(145, 1.6, 3.4), f(495, 2.0, 5.2), f(1440, 2.3, 5.7), f(3650, 2.2, 4.8)],
    intakeBaseHz: 310, intakeSlopePerRpm: 0.25, intakeQ: 2.5, intakeGain: 0.44,
    headerFireMult: 1.5, headerQ: 2.5, headerGain: 0.38,
    wotLpHz: 6700, offLpHz: 350, gasNoiseGain: 0.18, overrunHollowGain: 0.34,
    hybridMotor: { minHz: 270, maxHz: 2150, gain: 0.11, lowRpmBias: 0.40 },
    shiftCutMs: 28, shiftBark: 0.95, shiftClack: 0.42, overrunRate: 13, overrunGain: 0.78, overrunToneHz: 340,
    masterGain: 0.180, offLoadMakeup: 2.3, idleMakeup: 0.4, intakeHowl: 0.64,
  },

  // 18. Pagani Huayra: 6.0 L AMG TT 60° V12 (6,500 rpm) — deep smooth thunderous V12 bass, huge turbo spool and loud BOV flutter on lift/shift, heavy single-clutch AMT thump
  huayra: {
    ...catalogFields('huayra'),
    powertrain: 'ice', cylinders: 12, crank: 'v12-60', bankPattern: V12_BANKS, cylGains: V12_GAINS,
    pipeHz: [66, 72], pipeFeedback: 0.45, pipeLpHz: 1850, bankSpread: 0.15,
    pulseGain: 1.12, pulseDecayMs: 2.45, exhaustGrit: 0.54, harmonicMix: 0.30, idleLope: 0.025, revSlew: 1.15,
    harmonics: [0.04, 0.07, 0.68, 0.40, 0.20, 0.09],
    satDriveOn: 2.58, satDriveOff: 0.60, satAsym: 0.15,
    formants: [f(74, 1.4, 6.8), f(192, 1.6, 5.3), f(550, 1.8, 4.5), f(1560, 1.6, 2.7)],
    intakeBaseHz: 175, intakeSlopePerRpm: 0.10, intakeQ: 1.5, intakeGain: 0.30,
    headerFireMult: 1.5, headerQ: 2.0, headerGain: 0.32,
    wotLpHz: 3800, offLpHz: 290, gasNoiseGain: 0.21, overrunHollowGain: 0.38,
    turbo: { minHz: 2400, maxHz: 7800, gain: 0.068, spoolUpSec: 0.26, spoolDownSec: 0.38, rushGain: 0.36, bovKind: 'flutter', bovGain: 1.45 },
    shiftCutMs: 95, shiftBark: 0.90, shiftClack: 0.72, overrunRate: 9, overrunGain: 0.64, overrunToneHz: 165,
    masterGain: 0.205, offLoadMakeup: 1.75, idleMakeup: -0.75,
  },

  // 19. Red Bull RB19: 1.6 L turbo V6 hybrid F1 (12,000 rpm) — thin hard bark rising to a rasping scream, MGU whine, big turbo hiss, near-seamless shifts
  rb19: {
    ...catalogFields('rb19'),
    powertrain: 'hybrid', cylinders: 6, crank: 'v6-120', bankPattern: V6_BANKS, cylGains: V6_120_GAINS,
    pipeHz: [196, 207], pipeFeedback: 0.42, pipeLpHz: 4300, bankSpread: 0.08,
    pulseGain: 1.30, pulseDecayMs: 1.20, exhaustGrit: 0.80, harmonicMix: 0.32, idleLope: 0.035, revSlew: 2.4,
    harmonics: [0.0, 0.02, 0.58, 0.62, 0.38, 0.24],
    satDriveOn: 3.10, satDriveOff: 0.70, satAsym: 0.20,
    formants: [f(215, 1.8, 3.2), f(760, 2.2, 5.8), f(1650, 2.6, 6.6), f(3500, 2.3, 4.6)],
    intakeBaseHz: 360, intakeSlopePerRpm: 0.18, intakeQ: 2.0, intakeGain: 0.30,
    headerFireMult: 2.0, headerQ: 2.4, headerGain: 0.40,
    wotLpHz: 6000, offLpHz: 420, gasNoiseGain: 0.26, overrunHollowGain: 0.42,
    turbo: { minHz: 3800, maxHz: 10500, gain: 0.062, spoolUpSec: 0.08, spoolDownSec: 0.30, rushGain: 0.30, bovKind: 'wastegate', bovGain: 0.45 },
    hybridMotor: { minHz: 420, maxHz: 2600, gain: 0.075, lowRpmBias: 0.30 },
    gearWhine: { hzPerMps: 41, gain: 0.050, h2Gain: 0.014 },
    shiftCutMs: 16, shiftBark: 1.15, shiftClack: 0.80, overrunRate: 17, overrunGain: 0.85, overrunToneHz: 360,
    masterGain: 0.190, offLoadMakeup: 1.80, idleMakeup: -0.25,
  },

  // 20. BMW M4 GT3: 3.0 L twin-turbo straight-six (7,200 rpm) — hard, even inline-six bark through twin side pipes, turbo whistle & flat-shift cracks
  m4gt3: {
    ...catalogFields('m4gt3'),
    powertrain: 'ice', cylinders: 6, crank: 'i6', bankPattern: FLAT6_BANKS, cylGains: FLAT6_GAINS,
    pipeHz: [104, 111], pipeFeedback: 0.47, pipeLpHz: 2600, bankSpread: 0.10,
    pulseGain: 1.34, pulseDecayMs: 1.9, exhaustGrit: 0.76, harmonicMix: 0.28, idleLope: 0.04, revSlew: 1.45,
    harmonics: [0.0, 0.06, 0.70, 0.54, 0.34, 0.18],
    satDriveOn: 3.0, satDriveOff: 0.74, satAsym: 0.24,
    formants: [f(112, 1.6, 4.8), f(390, 1.9, 6.0), f(1050, 2.1, 6.2), f(2500, 1.8, 3.4)],
    intakeBaseHz: 250, intakeSlopePerRpm: 0.14, intakeQ: 1.8, intakeGain: 0.36,
    headerFireMult: 1.8, headerQ: 2.3, headerGain: 0.40,
    wotLpHz: 4400, offLpHz: 360, gasNoiseGain: 0.22, overrunHollowGain: 0.46,
    turbo: { minHz: 3000, maxHz: 8600, gain: 0.050, spoolUpSec: 0.18, spoolDownSec: 0.26, rushGain: 0.22, bovKind: 'wastegate', bovGain: 0.85 },
    gearWhine: { hzPerMps: 33, gain: 0.064, h2Gain: 0.017 },
    shiftCutMs: 38, shiftBark: 1.25, shiftClack: 1.05, overrunRate: 15, overrunGain: 0.95, overrunToneHz: 270,
    masterGain: 0.200, offLoadMakeup: 1.70, idleMakeup: 1.35,
  },

  // Patrol sedan: 5.7 L cross-plane V8 with muffled dual exhaust and a torque converter.
  patrol: {
    ...catalogFields('patrol'),
    powertrain: 'ice', cylinders: 8, crank: 'cross-plane', bankPattern: CROSS_PLANE_BANKS, cylGains: V8_CROSS_GAINS,
    pipeHz: [72, 85], pipeFeedback: 0.34, pipeLpHz: 1250, bankSpread: 0.17,
    pulseGain: 1.22, pulseDecayMs: 2.65, exhaustGrit: 0.48, harmonicMix: 0.32, idleLope: 0.06, revSlew: 0.85,
    harmonics: [0.42, 0.28, 0.78, 0.32, 0.15, 0.07],
    satDriveOn: 2.3, satDriveOff: 0.74, satAsym: 0.20,
    formants: [f(90, 1.5, 5.2), f(245, 1.7, 4.8), f(640, 1.7, 3.8), f(1850, 1.4, 2.7)],
    intakeBaseHz: 165, intakeSlopePerRpm: 0.1, intakeQ: 1.6, intakeGain: 0.48,
    headerFireMult: 1.5, headerQ: 1.8, headerGain: 0.28,
    wotLpHz: 3150, offLpHz: 305, gasNoiseGain: 0.18, overrunHollowGain: 0.32,
    shiftCutMs: 110, shiftBark: 0.28, shiftClack: 0.18, overrunRate: 0, overrunGain: 0, overrunToneHz: 180,
    masterGain: 0.227, offLoadMakeup: 1.5, idleMakeup: 1.58,
  },

  // Charger SRT Hellcat: 6.2 L supercharged cross-plane Hemi. Same firing order as the
  // patrol V8 with an open active exhaust, the 2.4 L twin-screw blower's whine and quick ZF shifts.
  hellcat: {
    ...catalogFields('hellcat'),
    powertrain: 'ice', cylinders: 8, crank: 'cross-plane', bankPattern: CROSS_PLANE_BANKS, cylGains: V8_CROSS_GAINS,
    pipeHz: [68, 80], pipeFeedback: 0.38, pipeLpHz: 1700, bankSpread: 0.19,
    pulseGain: 1.38, pulseDecayMs: 2.45, exhaustGrit: 0.62, harmonicMix: 0.36, idleLope: 0.08, revSlew: 0.95,
    harmonics: [0.46, 0.3, 0.82, 0.36, 0.18, 0.09],
    satDriveOn: 2.7, satDriveOff: 0.8, satAsym: 0.22,
    formants: [f(86, 1.5, 5.6), f(235, 1.7, 5.0), f(660, 1.8, 4.0), f(1900, 1.4, 2.9)],
    intakeBaseHz: 170, intakeSlopePerRpm: 0.11, intakeQ: 1.7, intakeGain: 0.52,
    headerFireMult: 1.55, headerQ: 1.9, headerGain: 0.34,
    wotLpHz: 3900, offLpHz: 330, gasNoiseGain: 0.2, overrunHollowGain: 0.4,
    supercharger: { orderPerRpm: 0.62, q: 8.5, gain: 0.115, h2Gain: 0.03 },
    shiftCutMs: 60, shiftBark: 0.6, shiftClack: 0.24, overrunRate: 9, overrunGain: 0.5, overrunToneHz: 190,
    masterGain: 0.232, offLoadMakeup: 1.5, idleMakeup: 0.9,
  },

  // McLaren 720S: twin-turbo flat-plane V8, smoother pipes and softer shifts than the 765LT.
  '720s': {
    ...catalogFields('720s'),
    powertrain: 'ice', cylinders: 8, crank: 'flat-plane', bankPattern: FLAT_PLANE_BANKS, cylGains: V8_FLAT_GAINS,
    pipeHz: [115, 128], pipeFeedback: 0.42, pipeLpHz: 2700, bankSpread: 0.12,
    pulseGain: 1.25, pulseDecayMs: 1.95, exhaustGrit: 0.67, harmonicMix: 0.31, idleLope: 0.035, revSlew: 1.32,
    harmonics: [0, 0, 0.66, 0.42, 0.34, 0.16],
    satDriveOn: 2.85, satDriveOff: 0.74, satAsym: 0.20,
    formants: [f(122, 1.6, 3.8), f(430, 2.0, 6.2), f(1170, 2.2, 5.7), f(2850, 1.9, 4.4)],
    intakeBaseHz: 290, intakeSlopePerRpm: 0.14, intakeQ: 1.8, intakeGain: 0.32,
    headerFireMult: 2.0, headerQ: 2.2, headerGain: 0.36,
    wotLpHz: 4700, offLpHz: 380, gasNoiseGain: 0.20, overrunHollowGain: 0.36,
    turbo: { minHz: 3200, maxHz: 8900, gain: 0.05, spoolUpSec: 0.21, spoolDownSec: 0.27, rushGain: 0.22, bovKind: 'whoosh', bovGain: 0.82 },
    shiftCutMs: 35, shiftBark: 0.92, shiftClack: 0.52, overrunRate: 12, overrunGain: 0.68, overrunToneHz: 340,
    masterGain: 0.190, offLoadMakeup: 1.85, idleMakeup: 0.96,
  },

  // Lamborghini Revuelto: 6.5 L naturally aspirated V12 with electric drive low in the range.
  revuelto: {
    ...catalogFields('revuelto'),
    powertrain: 'hybrid', cylinders: 12, crank: 'v12-60', bankPattern: V12_BANKS, cylGains: V12_GAINS,
    pipeHz: [158, 167], pipeFeedback: 0.44, pipeLpHz: 4400, bankSpread: 0.14,
    pulseGain: 1.16, pulseDecayMs: 1.48, exhaustGrit: 0.58, harmonicMix: 0.35, idleLope: 0.025, revSlew: 2.0,
    harmonics: [0, 0.02, 0.72, 0.40, 0.60, 0.24],
    satDriveOn: 2.60, satDriveOff: 0.64, satAsym: 0.16,
    formants: [f(162, 1.8, 3.2), f(605, 2.0, 4.6), f(1760, 2.3, 6.4), f(4100, 2.2, 4.8)],
    intakeBaseHz: 355, intakeSlopePerRpm: 0.27, intakeQ: 2.4, intakeGain: 0.47,
    headerFireMult: 2, headerQ: 2.4, headerGain: 0.40,
    wotLpHz: 7100, offLpHz: 410, gasNoiseGain: 0.20, overrunHollowGain: 0.38,
    hybridMotor: { minHz: 310, maxHz: 2250, gain: 0.14, lowRpmBias: 0.78 },
    shiftCutMs: 32, shiftBark: 1.05, shiftClack: 0.47, overrunRate: 12, overrunGain: 0.82, overrunToneHz: 390,
    masterGain: 0.115, offLoadMakeup: 3.45, idleMakeup: 0.88, intakeHowl: 0.72,
  },
};

export function getEngineRecipe(id: CarId): EngineRecipe {
  return ENGINE_RECIPES[id] ?? ENGINE_RECIPES.gt3;
}
