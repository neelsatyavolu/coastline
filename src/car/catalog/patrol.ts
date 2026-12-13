/** Approximate a loaded rear-drive patrol sedan with a 5.7 L V8 and push bumper. */
import type { CarEntry } from './types';

export const PATROL: CarEntry = {
  spec: {
    id: 'patrol',
    name: 'Highway Patrol V8',

    mass: 2050,
    yawInertia: 3650,
    wheelbase: 3.05,
    toFront: 1.405,
    toRear: 1.645,
    cgHeight: 0.56,
    halfWidth: 0.98,
    halfLength: 2.65,
    bodyAhead: -0.12,
    track: 1.63,
    wheelRadius: 0.352,

    grip: 1.08,
    tyreStiffness: 10,
    tyreShape: 1.32,

    dragArea: 0.84,
    downforceArea: 0.1,
    rollingResistance: 0.013,
    brakeForce: 25200,
    brakeBias: 0.63,
    frontDrive: 0,

    torque: [
      [0, 300], [1000, 386], [2000, 452], [3200, 505], [4200, 536], [5250, 500], [5800, 437],
    ],
    idleRpm: 650,
    redlineRpm: 5800,
    launchRpm: 2400,
    gears: [3.59, 2.19, 1.41, 1, 0.83],
    reverseGear: 3.16,
    finalDrive: 3.06,
    efficiency: 0.88,
    shiftSeconds: 0.19,
    topSpeed: 241 / 3.6,
  },
  look: {
    model: 'models/cars/patrol.glb',
    paints: [{ name: 'State trooper', colour: 0xffffff }],
    materials: [
      { match: /^State Trooper/, role: 'paint' },
      { match: /^Window$/, role: 'glass', tune: { opacity: 0.45 } },
      { match: /^(Headlight|Taillight) Glass/, role: 'glass', tune: { opacity: 0.14 } },
      { match: /^Tires$/, role: 'tyre', tune: { color: 0x212125 } },
      { match: /^Interior$/, role: 'cabin', tune: { color: 0x242629 } },
      { match: /^(Rims|Disc Caliper|Exhaust)/, role: 'metal' },
      { match: /^bar_red$/, role: 'lamp', tune: { color: 0x740b05 } },
      { match: /^bar_blue$/, role: 'lamp', tune: { color: 0x052074 } },
    ],
    dash: 'gt',
    mounts: {
      cockpit: { eye: [-0.45, 1.23, 0.19], aim: [-0.43, 0.82, -3], fov: 66 },
      hood: { eye: [0, 1.23, -1.04], aim: [0, 0.85, -7], fov: 66 },
      bumper: { eye: [0, 0.62, -2.62], aim: [0, 0.62, -8], fov: 70 },
      wheel: { eye: [1.57, 0.67, 2.61], aim: [0.87, 0.44, -2], fov: 62 },
    },
    chase: { distance: 6.8, height: 2.13 },
    credit: {
      title: 'American Highway Patrol Car',
      author: 'Unknown',
      url: '',
      licence: 'User-supplied model, licence unspecified',
    },
  },
};
