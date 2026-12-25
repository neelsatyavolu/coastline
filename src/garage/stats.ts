/** The figures and credit the garage shows for a car. */
import type { CarEntry, CarId, CarLook, CarSpec } from '../car/catalog/types';
import { engineTorque } from '../car/spec';

export interface Figures {
  /** Peak power, kW. */
  readonly kw: number;
  /** kg. */
  readonly mass: number;
  /** m/s. */
  readonly topSpeed: number;
  /** Seconds from rest to 100 km/h. */
  readonly zeroTo100: number;
}

/**
 * What each car's own physics does from rest to 100 km/h on a level straight,
 * full throttle, automatic, full help. `tests/garage.test.ts` measures these
 * again and fails when a car's figures are retuned without updating them.
 */
export const ZERO_TO_100: Readonly<Record<CarId, number>> = {
  patrol: 6.42, hellcat: 3.9, '720s': 3.14, revuelto: 2.5,
  gt3: 3.31, vanquish: 3.88, emira: 4.42, taycan: 3.63, p1: 2.98, '765lt': 2.96, w1: 2.85, nevera: 1.98, one1: 2.89, jesko: 2.7, gt3rs: 3.22, f296: 3.01, supra: 3.42, czinger: 1.93, valkyrie: 2.69, '918': 2.19, laferrari: 2.91, huayra: 3.06, rb19: 2.45, m4gt3: 3.38,
};

/** Highest power on the torque curve up to the redline, kW. */
export function peakPower(spec: CarSpec): number {
  let best = 0;
  for (let rpm = 0; rpm <= spec.redlineRpm; rpm += 25) {
    best = Math.max(best, (engineTorque(spec, rpm) * rpm * Math.PI) / 30 / 1000);
  }
  return best;
}

export function figuresOf(spec: CarSpec): Figures {
  return { kw: peakPower(spec), mass: spec.mass, topSpeed: spec.topSpeed, zeroTo100: ZERO_TO_100[spec.id] };
}

export interface Readout {
  readonly label: string;
  readonly value: string;
  readonly unit: string;
}

const whole = (value: number): string => Math.round(value).toLocaleString('en-US');

/** Imperial with mph, metric with km/h. The sprint is always to 100 km/h, which is 62 mph. */
export function readouts(figures: Figures, units: 'mph' | 'kmh'): readonly Readout[] {
  const mph = units === 'mph';
  return [
    { label: 'Power', value: whole(mph ? figures.kw * 1.341 : figures.kw), unit: mph ? 'hp' : 'kW' },
    { label: 'Weight', value: whole(mph ? figures.mass * 2.20462 : figures.mass), unit: mph ? 'lb' : 'kg' },
    { label: 'Top speed', value: whole(figures.topSpeed * (mph ? 2.23694 : 3.6)), unit: mph ? 'mph' : 'km/h' },
    { label: mph ? '0–62 mph' : '0–100 km/h', value: figures.zeroTo100.toFixed(1), unit: 's' },
  ];
}

/** "Rear-wheel drive, 6 gears", with "Electric" first for the cars without an engine. */
export function summary({ spec, look }: CarEntry): string {
  const parts = [
    ...(look.dash === 'electric' ? ['Electric'] : []),
    spec.frontDrive > 0 ? 'all-wheel drive' : 'rear-wheel drive',
    `${spec.gears.length} gears`,
  ];
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface Credit {
  readonly title: string;
  readonly author: string;
  readonly url: string;
  /** As written on Creative Commons' own pages, e.g. "CC BY-NC-SA 4.0". */
  readonly licence: string;
  readonly licenceUrl: string;
}

/** The model credit in a readable form, from the fields copied out of the model file. */
export function creditOf({ credit }: CarLook): Credit {
  // "Head to Turbosquid - Allay Design (https://sketchfab.com/...)" credits Allay Design.
  const author = credit.author.replace(/\s*\(.*\)\s*$/, '').split(' - ').at(-1)!.trim();
  const code = /^CC-([A-Z-]+)-(\d\.\d)/.exec(credit.licence);
  const licence = code ? `CC ${code[1]} ${code[2]}`
    : credit.licence.replace(/\s*\(.*\)\s*$/, '').replace(/^SKETCHFAB Standard$/, 'Sketchfab Standard licence');
  const link = /\((https?:\/\/[^)]+)\)/.exec(credit.licence)?.[1] ?? 'https://creativecommons.org/licenses/';
  return { title: credit.title, author, url: credit.url, licence, licenceUrl: link.replace(/^http:/, 'https:') };
}
