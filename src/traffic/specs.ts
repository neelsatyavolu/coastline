/** What the traffic simulation and sound need to know about each kind of vehicle. */

export type EngineKind = 'four' | 'eight' | 'diesel' | 'bike' | 'sports';

export interface VehicleSpec {
  readonly id: string;
  /** Collision footprint in metres, without mirrors. */
  readonly length: number;
  readonly width: number;
  /** Top of the roof, or the rider's helmet, above the road. */
  readonly height: number;
  readonly mass: number;
  /** Strongest comfortable acceleration, m/s². */
  readonly accel: number;
  /** Range of preferred cruising speeds, m/s. */
  readonly cruise: readonly [number, number];
  /** Lateral acceleration its driver accepts in a bend, m/s². */
  readonly cornering: number;
  /** How often it appears relative to the others. */
  readonly weight: number;
  readonly engine: EngineKind;
  /** Horn pitch in hertz. */
  readonly horn: number;
  /** Linear RGB paint choices. */
  readonly paints: ReadonlyArray<readonly [number, number, number]>;
}

type Paint = readonly [number, number, number];
const WHITE: Paint = [0.72, 0.72, 0.70];
const PEARL: Paint = [0.62, 0.60, 0.55];
const SILVER: Paint = [0.46, 0.48, 0.50];
const GRAPHITE: Paint = [0.075, 0.082, 0.092];
const BLACK: Paint = [0.008, 0.009, 0.011];
const NAVY: Paint = [0.012, 0.045, 0.16];
const BLUE: Paint = [0.02, 0.16, 0.42];
const RED: Paint = [0.40, 0.012, 0.008];
const BURGUNDY: Paint = [0.13, 0.008, 0.018];
const GREEN: Paint = [0.018, 0.09, 0.05];
const SAND: Paint = [0.36, 0.28, 0.17];
const TEAL: Paint = [0.012, 0.19, 0.2];
const ORANGE: Paint = [0.55, 0.12, 0.008];
const YELLOW: Paint = [0.75, 0.45, 0.012];
const CREAM: Paint = [0.68, 0.62, 0.46];

const EVERYDAY = [WHITE, SILVER, GRAPHITE, BLACK, NAVY, RED, BLUE, PEARL, BURGUNDY, GREEN] as const;

export const VEHICLES: readonly VehicleSpec[] = [
  { id: 'sedan', length: 4.74, width: 1.86, height: 1.47, mass: 1520, accel: 2.2, cruise: [21, 28], cornering: 4.6, weight: 1.5, engine: 'four', horn: 410, paints: EVERYDAY },
  { id: 'hatchback', length: 4.03, width: 1.79, height: 1.52, mass: 1260, accel: 2.1, cruise: [20, 27], cornering: 4.6, weight: 1.2, engine: 'four', horn: 440, paints: [...EVERYDAY, TEAL, ORANGE, YELLOW] },
  { id: 'suv', length: 4.78, width: 1.97, height: 1.9, mass: 1980, accel: 2, cruise: [20, 27], cornering: 4, weight: 1.5, engine: 'four', horn: 380, paints: [...EVERYDAY, SAND, SAND] },
  { id: 'pickup', length: 5.46, width: 2.02, height: 1.97, mass: 2320, accel: 1.9, cruise: [19, 27], cornering: 3.8, weight: 1, engine: 'eight', horn: 335, paints: [WHITE, BLACK, RED, GRAPHITE, SILVER, NAVY, GREEN, SAND] },
  { id: 'van', length: 5.26, width: 2.04, height: 2.48, mass: 2400, accel: 1.4, cruise: [18, 24], cornering: 3.2, weight: 0.65, engine: 'diesel', horn: 350, paints: [WHITE, WHITE, WHITE, SILVER, NAVY, YELLOW] },
  { id: 'camper', length: 5.9, width: 2.18, height: 2.92, mass: 3100, accel: 1.1, cruise: [17, 22], cornering: 2.8, weight: 0.5, engine: 'diesel', horn: 300, paints: [CREAM, WHITE, TEAL, SAND] },
  { id: 'motorcycle', length: 2.1, width: 0.86, height: 1.59, mass: 290, accel: 3.4, cruise: [23, 31], cornering: 6, weight: 0.45, engine: 'bike', horn: 520, paints: [RED, BLACK, BLUE, ORANGE, WHITE, GREEN] },
  { id: 'coupe', length: 4.48, width: 1.96, height: 1.24, mass: 1500, accel: 3.2, cruise: [24, 31], cornering: 5.6, weight: 0.5, engine: 'sports', horn: 470, paints: [RED, YELLOW, BLACK, SILVER, BLUE, WHITE] },
  { id: 'concept', length: 4.3, width: 2.1, height: 1.15, mass: 1450, accel: 3, cruise: [23, 30], cornering: 5.4, weight: 0.4, engine: 'sports', horn: 490, paints: [BURGUNDY, PEARL, GRAPHITE, TEAL, ORANGE] },
];

export const specOf = (kind: number): VehicleSpec => VEHICLES[kind]!;
