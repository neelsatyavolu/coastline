/** The people a shift sends you after: what they drive, how they behave and what dispatch says. */
import { LT765 } from '../car/catalog/765lt';
import { JESKO } from '../car/catalog/jesko';
import { SUPRA } from '../car/catalog/supra';
import type { CarEntry, CarSpec } from '../car/catalog/types';
import { randomStream } from '../core/noise';
import { VEHICLES } from '../traffic/specs';
import { PURSUIT_SPEED } from './pace';
import { suspectSpec } from './roadside';
import type { Spot } from './town/spots';
import type { SiteKind } from './town/sites';

/** Suspects of a shift drawn as traffic cars are numbered from here, clear of the traffic’s and the parked cars’ own. */
export const SUSPECT_ID = 2_000_000;

export interface Nerve {
  /** Swerves at a cruiser alongside and brakes in front of one behind. */
  readonly rams?: boolean;
  /** Gives up once stopped with a cruiser in front of them. */
  readonly yields?: boolean;
  /** How much of each blow the car shrugs off: 1 takes them in full, 2 takes half. */
  readonly tough?: number;
}

export interface Offender extends Nerve {
  readonly id: 'reckless' | 'joyride' | 'van' | 'pickup' | 'hitrun' | 'racer' | 'takeover' | 'hypercar' | 'heist';
  /** When in a shift it comes: first, last or in between. */
  readonly turn: 'first' | 'middle' | 'last';
  readonly name: string;
  readonly spec: CarSpec;
  /** A model of its own, or the kind of traffic car it is drawn as. */
  readonly entry?: CarEntry;
  readonly kind?: number;
  /** Speed it runs at on an open road, m/s. */
  readonly cruise: number;
  /** Points for stopping it. */
  readonly worth: number;
  readonly from: readonly SiteKind[];
  /** What dispatch says; `at` is where. */
  readonly report: (at: string) => string;
  /** How to go about it, once it runs. */
  readonly tip: string;
}

const kindOf = (id: string): number => VEHICLES.findIndex((v) => v.id === id);
const ordinary = (id: string, cruise: number) => ({ kind: kindOf(id), spec: suspectSpec(kindOf(id)), cruise });

export const OFFENDERS: readonly Offender[] = [
  {
    id: 'reckless', turn: 'first', name: 'Reckless driver', ...ordinary('hatchback', 44), worth: 400, yields: true,
    from: ['school', 'playground', 'library'],
    report: (at) => `Hatchback driving on the sidewalk ${at}.`,
    tip: 'Likely to give up if you box them in.',
  },
  {
    id: 'joyride', turn: 'first', name: 'Joyriders', ...ordinary('sedan', 44), worth: 400, yields: true,
    from: ['court', 'playground', 'diner'],
    report: (at) => `Teenagers joyriding in a sedan ${at}.`,
    tip: 'Get in front and they’ll give up.',
  },
  {
    id: 'van', turn: 'middle', name: 'Getaway van', ...ordinary('van', 45), worth: 500, tough: 1.5,
    from: ['gas', 'diner'],
    report: (at) => `Robbery ${at}. They left in a van.`,
    tip: 'It’s heavy. Spikes work better than shoving.',
  },
  {
    id: 'pickup', turn: 'middle', name: 'Stolen pickup', ...ordinary('pickup', 48), worth: 600, tough: 1.35, rams: true,
    from: ['diner', 'church', 'gas'],
    report: (at) => `Stolen pickup spotted ${at}. The driver has already rammed one unit.`,
    tip: 'Don’t sit alongside. It will swerve at you.',
  },
  {
    id: 'hitrun', turn: 'middle', name: 'Hit-and-run SUV', ...ordinary('suv', 47), worth: 550, tough: 1.25,
    from: ['school', 'library', 'church'],
    report: (at) => `Hit and run ${at}. Look for a damaged SUV.`,
    tip: 'It’s slow to turn. Catch it in corners.',
  },
  {
    id: 'racer', turn: 'middle', name: 'Street racer', spec: SUPRA.spec, entry: SUPRA, cruise: PURSUIT_SPEED, worth: 700,
    from: ['court', 'diner', 'gas'],
    report: (at) => `Supra doing burnouts ${at}.`,
    tip: 'It’s quick. Tap a rear corner to spin it.',
  },
  {
    id: 'takeover', turn: 'middle', name: 'Street takeover', ...ordinary('coupe', 50), worth: 650,
    from: ['court', 'gas', 'school'],
    report: (at) => `Drivers have taken over the street ${at}. The coupe is yours.`,
    tip: 'It’s fast but light. Hit it hard.',
  },
  {
    id: 'hypercar', turn: 'last', name: 'Stolen Jesko', spec: JESKO.spec, entry: JESKO, cruise: PURSUIT_SPEED * 1.08, worth: 1000, tough: 0.85,
    from: ['library', 'court', 'church'],
    report: (at) => `Stolen Koenigsegg Jesko ${at}. All units, this is the big one.`,
    tip: 'You won’t outrun it. Get a roadblock ahead of it.',
  },
  {
    id: 'heist', turn: 'last', name: 'Dealership heist', spec: LT765.spec, entry: LT765, cruise: PURSUIT_SPEED * 1.06, worth: 950, tough: 0.85,
    from: ['gas', 'diner', 'library'],
    report: (at) => `McLaren 765LT stolen from a dealership, last seen ${at}. All units respond.`,
    tip: 'Lay spikes early. It’s hard to catch.',
  },
];

/** One of a kind of car's paints for a suspect, by number: any but the whites, which burn out in the headlights and are everywhere in traffic. */
export function suspectPaint(kind: number, roll: number): number {
  const choices = VEHICLES[kind]!.paints.flatMap((paint, i) => (Math.min(...paint) < 0.5 ? [i] : []));
  return choices[roll % choices.length]!;
}

const PLACES: Partial<Record<SiteKind, string>> = {
  school: 'by the school', playground: 'by the playground', library: 'at the library', gas: 'at the gas station',
  diner: 'at the diner', church: 'outside the church', court: 'by the basketball court',
};

export const whereabouts = ({ site, street }: Pick<Spot, 'site' | 'street'>): string =>
  `${site ? `${PLACES[site] ?? 'near a landmark'} ` : ''}on ${street}`;

/** Five calls: an easy one first, a hypercar last, and three of the rest between them in any order. */
export function roster(seed: number): readonly Offender[] {
  const random = randomStream(seed);
  const draw = (turn: Offender['turn'], count: number) => OFFENDERS.filter((o) => o.turn === turn)
    .map((o) => ({ o, at: random() })).sort((a, b) => a.at - b.at).slice(0, count).map(({ o }) => o);
  return [...draw('first', 1), ...draw('middle', 3), ...draw('last', 1)];
}
