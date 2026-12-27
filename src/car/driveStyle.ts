/** How the self-driving car drives: its pace, how close it follows and how readily it overtakes. */

export type DriveStyleId = 'sloth' | 'chill' | 'standard' | 'hurry' | 'madmax';

export interface DriveStyle {
  readonly id: DriveStyleId;
  readonly name: string;
  /** Speed it holds on an open road, m/s. */
  readonly cruise: number;
  /** Share of the standard sideways acceleration it accepts in bends. */
  readonly cornering: number;
  /** Braking it plans on for bends, m/s² on a dry road. */
  readonly braking: number;
  /** Hardest it presses the throttle and the brake, 0..1. */
  readonly pedal: number;
  /** Seconds of its own speed it leaves to the vehicle ahead, on top of a few metres. */
  readonly headway: number;
  /** Braking it plans on behind traffic, m/s². */
  readonly trafficBraking: number;
  /** Whether it changes lane to pass slower traffic. */
  readonly passes: boolean;
  /** Never waits behind traffic: goes through any gap there is, wherever it is across the road. */
  readonly threads?: boolean;
  /** How hard it presses traffic it is stuck behind to move over: 1 waits as a patient driver does. */
  readonly push: number;
  /** How much faster another lane must let it go to be worth moving to, m/s. */
  readonly worth: number;
  /** Seconds of closing speed it leaves to vehicles in a lane it moves into. */
  readonly gapTime: number;
  /** How much faster than a vehicle pulled over for it that it goes by, m/s; 7 unless set. */
  readonly squeeze?: number;
  /** Share of the usual room it leaves beside a vehicle pulled over for it, and to one coming; 1 unless set. */
  readonly berth?: number;
  /**
   * Passing in the oncoming lane: the time until the next oncoming vehicle must
   * be `margin` times the time the pass takes, plus `spare` seconds, and at
   * most `cars` vehicles are passed in one go. `accel` is the acceleration the
   * pass is planned on, m/s², and `swing` the seconds it allows to get across.
   * Null never crosses the line.
   */
  readonly oncoming: {
    readonly margin: number; readonly spare: number; readonly cars: number; readonly accel: number; readonly swing: number;
  } | null;
}

export const DRIVE_STYLES: readonly DriveStyle[] = [
  {
    id: 'sloth', name: 'Sloth', cruise: 19.5, cornering: 0.6, braking: 2, pedal: 0.5, headway: 1.1, trafficBraking: 2.6,
    passes: false, push: 1, worth: Infinity, gapTime: 3, oncoming: null,
  },
  {
    id: 'chill', name: 'Chill', cruise: 26.5, cornering: 0.8, braking: 2.5, pedal: 0.65, headway: 0.8, trafficBraking: 3.2,
    passes: true, push: 1, worth: 5, gapTime: 2.6, oncoming: { margin: 1.7, spare: 3, cars: 1, accel: 2.5, swing: 1.2 },
  },
  {
    id: 'standard', name: 'Standard', cruise: 31, cornering: 1, braking: 3, pedal: 0.82, headway: 0.45, trafficBraking: 3.8,
    passes: true, threads: true, push: 1, worth: 3, gapTime: 2, oncoming: { margin: 1.5, spare: 2, cars: 1, accel: 4, swing: 1.2 },
  },
  {
    id: 'hurry', name: 'Hurry', cruise: 41.5, cornering: 1.1, braking: 4.5, pedal: 0.95, headway: 0.35, trafficBraking: 5,
    passes: true, threads: true, push: 1, worth: 2, gapTime: 1.4, oncoming: { margin: 1.35, spare: 1.5, cars: 2, accel: 5.4, swing: 1.2 },
  },
  {
    id: 'madmax', name: 'Mad Max', cruise: 72, cornering: 1.35, braking: 7.5, pedal: 1, headway: 0.18, trafficBraking: 8,
    passes: true, threads: true, push: 3, worth: 1.5, gapTime: 0.9, oncoming: { margin: 1.05, spare: 0.4, cars: 6, accel: 8, swing: 0.7 },
  },
];

export const DRIVE_STYLE_IDS = DRIVE_STYLES.map((style) => style.id);

export const STANDARD = DRIVE_STYLES[2]!;

export const driveStyle = (id: DriveStyleId): DriveStyle => DRIVE_STYLES.find((style) => style.id === id) ?? STANDARD;

/** The style after `id`, for a key that steps through them. */
export const nextDriveStyle = (id: DriveStyleId): DriveStyle =>
  DRIVE_STYLES[(DRIVE_STYLES.findIndex((style) => style.id === id) + 1) % DRIVE_STYLES.length]!;
