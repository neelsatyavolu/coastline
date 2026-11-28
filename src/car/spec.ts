/** Figures approximating the Mercedes-AMG GT3: 6.2 L V8, six-speed sequential. */
export const SPEC = {
  mass: 1380,
  yawInertia: 1750,
  wheelbase: 2.63,
  /** Centre of mass to front and rear axles. */
  toFront: 1.35,
  toRear: 1.28,
  cgHeight: 0.38,
  halfWidth: 1.02,
  halfLength: 2.32,
  wheelRadius: 0.35,

  /** Slick tyres, forgiving past the limit so slides can be caught. */
  grip: 1.5,
  tyreStiffness: 11,
  tyreShape: 1.34,

  dragArea: 0.95,
  downforceArea: 2.5,
  rollingResistance: 0.014,
  brakeForce: 21000,
  brakeBias: 0.6,

  idleRpm: 1100,
  redlineRpm: 7500,
  launchRpm: 4200,
  gears: [2.9, 2.12, 1.66, 1.36, 1.14, 0.96],
  reverseGear: 2.7,
  finalDrive: 3.55,
  efficiency: 0.92,
  shiftSeconds: 0.075,
} as const;

/** [rpm, Nm] */
const TORQUE: ReadonlyArray<readonly [number, number]> = [
  [0, 330], [1100, 430], [2000, 525], [3000, 592], [4000, 640], [5000, 655],
  [5800, 635], [6500, 600], [7000, 562], [7500, 505], [8200, 330],
];

export function engineTorque(rpm: number): number {
  for (let i = 1; i < TORQUE.length; i++) {
    const [r1, t1] = TORQUE[i]!;
    if (rpm <= r1) {
      const [r0, t0] = TORQUE[i - 1]!;
      return t0 + (t1 - t0) * Math.max(0, (rpm - r0) / (r1 - r0));
    }
  }
  return TORQUE[TORQUE.length - 1]![1];
}
