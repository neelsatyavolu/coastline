/** What a car is, as data: the figures the physics reads and the model that is drawn. */
export type CarId =
  | 'gt3' | 'vanquish' | 'emira' | 'taycan' | 'p1' | '765lt' | 'w1' | 'nevera' | 'one1' | 'jesko';

/** SI units: kg, m, N, seconds; engine speeds in rpm. */
export interface CarSpec {
  readonly id: CarId;
  readonly name: string;

  readonly mass: number;
  readonly yawInertia: number;
  readonly wheelbase: number;
  /** Centre of mass to front and rear axles. */
  readonly toFront: number;
  readonly toRear: number;
  readonly cgHeight: number;
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly wheelRadius: number;

  readonly grip: number;
  readonly tyreStiffness: number;
  readonly tyreShape: number;

  readonly dragArea: number;
  readonly downforceArea: number;
  readonly rollingResistance: number;
  readonly brakeForce: number;
  /** Front share of the braking. */
  readonly brakeBias: number;
  /** Front share of the drive force: 0 is rear drive, at most 0.5. */
  readonly frontDrive: number;

  /** [rpm, Nm], in rising order of rpm. */
  readonly torque: ReadonlyArray<readonly [number, number]>;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly launchRpm: number;
  /** Forward ratios, first gear first. */
  readonly gears: ReadonlyArray<number>;
  readonly reverseGear: number;
  readonly finalDrive: number;
  readonly efficiency: number;
  readonly shiftSeconds: number;
  /** Speed in m/s past which the limiter takes the power away; top gear must reach it. */
  readonly topSpeed: number;
}

export interface CarLook {
  /** Path of the model under the public assets. */
  readonly model: string;
}

export interface CarEntry {
  readonly spec: CarSpec;
  readonly look: CarLook;
}
