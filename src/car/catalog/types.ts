/** What a car is, as data: the figures the physics reads and the model that is drawn. */
export type CarId =
  | 'gt3' | 'vanquish' | 'emira' | 'taycan' | 'p1' | '765lt' | 'w1' | 'nevera' | 'one1' | 'jesko'
  | 'gt3rs' | 'f296' | 'supra' | 'czinger' | 'valkyrie'
  | '918' | 'laferrari' | 'huayra' | 'rb19' | 'm4gt3' | '720s' | 'revuelto' | 'patrol' | 'hellcat';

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
  /**
   * Metres the middle of the body, and so the collision box, sits ahead of the centre
   * of mass. Default 0. Mid-engined cars carry their weight behind the middle.
   */
  readonly bodyAhead?: number;
  /** Distance between the left and right hub centres. */
  readonly track: number;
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
  /**
   * Share of the drive force the motors may move from the inside wheels to the outside
   * ones, to turn the car. Default 0: no torque vectoring.
   */
  readonly torqueVectoring?: number;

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

/** See `CarSpec.bodyAhead`. */
export const bodyAhead = (spec: CarSpec): number => spec.bodyAhead ?? 0;

/** A camera fixed to the car, in the car's frame: +X right, +Y up, -Z forward. */
export interface Mounted {
  readonly eye: readonly [number, number, number];
  readonly aim: readonly [number, number, number];
  readonly fov: number;
}

/**
 * How a source material is drawn. `trim` keeps the material as authored;
 * `hidden` is not drawn. Lamps, mirrors and the dash screen are chosen by
 * node group in the asset, not by material.
 */
export type MaterialRole = 'paint' | 'glass' | 'tyre' | 'metal' | 'cabin' | 'lamp' | 'trim' | 'hidden';

export interface MaterialTune {
  /** sRGB hex. */
  readonly color?: number;
  readonly opacity?: number;
  readonly metalness?: number;
  readonly roughness?: number;
  readonly envMapIntensity?: number;
  /** Drop the base colour map. */
  readonly noMap?: boolean;
}

export interface MaterialRule {
  /** Tested against the material name; the first rule that matches wins. */
  readonly match: RegExp;
  readonly role: MaterialRole;
  /** Casts a shadow. Defaults: paint, tyre, metal and trim do; the rest do not. */
  readonly shadow?: boolean;
  readonly tune?: MaterialTune;
}

/** How the live dash display is laid out. */
export type DashStyle = 'race' | 'gt' | 'electric';

export interface CarLook {
  /** Path of the model under the public assets, e.g. `models/cars/gt3.glb`. */
  readonly model: string;
  /** The first is the default. A textured livery multiplies by the colour, so use white to keep it. */
  readonly paints: ReadonlyArray<{ readonly name: string; readonly colour: number }>;
  /** Unmatched materials are `trim`. */
  readonly materials: ReadonlyArray<MaterialRule>;
  readonly dash: DashStyle;
  /** No windscreen: rain draws no drops or wipers from the driver's seat. */
  readonly openCockpit?: boolean;
  /** The dash display is built into the steering wheel and turns with it. */
  readonly screenOnWheel?: boolean;
  readonly mounts: Readonly<Record<'cockpit' | 'hood' | 'bumper' | 'wheel', Mounted>>;
  /** Chase camera: metres behind and above the car. The wide chase scales from these. */
  readonly chase: { readonly distance: number; readonly height: number };
  /** Copied from the source model's `asset.extras`; `licence` must match its `license` exactly. */
  readonly credit: { readonly title: string; readonly author: string; readonly url: string; readonly licence: string };
}

export interface CarEntry {
  readonly spec: CarSpec;
  readonly look: CarLook;
}
