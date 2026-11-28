/** Figures approximating the Mercedes-AMG GT3: 6.2 L V8, six-speed sequential. */
import type { CarEntry } from './types';

export const GT3: CarEntry = {
  spec: {
    id: 'gt3',
    name: 'Mercedes-AMG GT3',

    mass: 1380,
    yawInertia: 1750,
    wheelbase: 2.63,
    toFront: 1.35,
    toRear: 1.28,
    cgHeight: 0.38,
    halfWidth: 1.02,
    halfLength: 2.32,
    wheelRadius: 0.35,

    // Slick tyres, forgiving past the limit so slides can be caught.
    grip: 1.5,
    tyreStiffness: 11,
    tyreShape: 1.34,

    dragArea: 0.95,
    downforceArea: 2.5,
    rollingResistance: 0.014,
    brakeForce: 21000,
    brakeBias: 0.6,
    frontDrive: 0,

    torque: [
      [0, 330], [1100, 430], [2000, 525], [3000, 592], [4000, 640], [5000, 655],
      [5800, 635], [6500, 600], [7000, 562], [7500, 505], [8200, 330],
    ],
    idleRpm: 1100,
    redlineRpm: 7500,
    launchRpm: 4200,
    gears: [2.9, 2.12, 1.66, 1.36, 1.14, 0.96],
    reverseGear: 2.7,
    finalDrive: 3.55,
    efficiency: 0.92,
    shiftSeconds: 0.075,
    // Where top gear meets the redline, so the rev limiter acts first.
    topSpeed: 80.65,
  },
  look: { model: 'models/car.glb' },
};
