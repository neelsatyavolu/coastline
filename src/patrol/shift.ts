/** The rules of a shift: what each call earns and the grade at the end. Pure. */
export type Outcome = 'caught' | 'escaped';

/** What happened during one call. */
export interface Tally {
  /** Seconds from the suspect running to the arrest. */
  readonly seconds: number;
  readonly pits: number;
  readonly nearMisses: number;
  /** Drivers hit hard, and fences and the like flattened. */
  readonly crashes: number;
  readonly property: number;
  /** People who had to jump out of the way. */
  readonly scares: number;
  /** Cruisers written off before it, each swapped for a fresh one. */
  readonly cruisers: number;
  /** The suspect gave up. */
  readonly surrendered: boolean;
  /** Tyres spiked, or stopped at a roadblock. */
  readonly gear: boolean;
  /** Arrests in a row just before this one. */
  readonly streak: number;
}

export const NO_TALLY: Tally = { seconds: 0, pits: 0, nearMisses: 0, crashes: 0, property: 0, scares: 0, cruisers: 0, surrendered: false, gear: false, streak: 0 };

export interface Line { readonly label: string; readonly points: number }
export interface Result { readonly name: string; readonly outcome: Outcome; readonly lines: readonly Line[]; readonly points: number; readonly tally: Tally }

export const POINTS = {
  pit: 150, nearMiss: 15, surrender: 150, gear: 100, clean: 150, crash: -75, property: -10, scare: -40, cruiser: -150,
  /** For an instant arrest, falling to nothing over `slow` seconds. */
  quick: 400, slow: 150,
  /** For each arrest in a row before this one. */
  streak: 50,
} as const;
const MOST = { pits: 2, nearMisses: 10, property: 15, scares: 5 } as const;

const plural = (n: number, one: string, many = `${one}s`): string => (n === 1 ? one : `${n} ${many}`);

export function settle(name: string, worth: number, outcome: Outcome, t: Tally): Result {
  const near = Math.min(MOST.nearMisses, t.nearMisses);
  const lines = ([
    [outcome === 'caught' && worth, 'Arrest'],
    [outcome === 'caught' && Math.round(POINTS.quick * Math.max(0, 1 - t.seconds / POINTS.slow) / 10) * 10, 'Quick work'],
    [outcome === 'caught' && Math.min(MOST.pits, t.pits) * POINTS.pit, plural(Math.min(MOST.pits, t.pits), 'PIT')],
    [outcome === 'caught' && t.surrendered && POINTS.surrender, 'Gave up'],
    [outcome === 'caught' && t.gear && POINTS.gear, 'Spikes or roadblock'],
    [outcome === 'caught' && !t.crashes && !t.property && !t.scares && POINTS.clean, 'Clean driving'],
    [outcome === 'caught' && t.streak * POINTS.streak, `${t.streak + 1} in a row`],
    [near * POINTS.nearMiss, plural(near, 'Near miss', 'near misses')],
    [t.crashes * POINTS.crash, plural(t.crashes, 'Driver hit', 'drivers hit')],
    [Math.min(MOST.property, t.property) * POINTS.property, 'Property damage'],
    [Math.min(MOST.scares, t.scares) * POINTS.scare, plural(t.scares, 'Pedestrian scared', 'pedestrians scared')],
    [t.cruisers * POINTS.cruiser, 'Fresh cruiser'],
  ] as const).filter((line): line is [number, string] => !!line[0]).map(([points, label]) => ({ label, points }));
  return { name, outcome, lines, points: Math.max(0, lines.reduce((sum, { points }) => sum + points, 0)), tally: t };
}

/** Points above its arrests that a near-perfect shift earns on each call. */
const STYLE = 750;
const GRADES = [[0.97, 'A+'], [0.84, 'A'], [0.68, 'B'], [0.5, 'C'], [0.25, 'D']] as const;
export type Grade = (typeof GRADES)[number][1] | 'F';

/** `worth` is what every arrest of the shift would pay. */
export function grade(points: number, worth: number, calls: number): Grade {
  const share = points / (worth + calls * STYLE);
  return GRADES.find(([least]) => share >= least)?.[1] ?? 'F';
}

/** How sound the cruiser is, 1 to 0, from the dents on each side. */
export const condition = (damage: Readonly<Record<string, number>>): number =>
  Math.max(0, 1 - Object.values(damage).reduce((sum, side) => sum + side, 0) / 3.2);

/** A cruiser in worse shape than this at the end of a call is swapped for a fresh one. */
export const WRITE_OFF = 0.35;

/** The most throttle a battered engine gives. */
export const strength = (health: number): number => (health >= 0.5 ? 1 : 0.6 + 0.8 * health);
